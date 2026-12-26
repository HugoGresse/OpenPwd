import * as v from 'valibot';
import { ENTRY_LIMITS } from '../entry-limits';
import { projectOfKey } from '../kms-key';
import { MAX_TOTP_LINK, parseTotp, toOtpauthUri } from '../totp';
import type { SecretCipher } from './crypto/cipher';
import {
	buildAad,
	describeSelector,
	fieldLabelsOf,
	parseBlob,
	selectSecret,
	serializeBlob,
	type SecretBlob,
	type SecretSelector
} from './crypto/secret-blob';
import { DomainError } from './failures';
import { formText } from './forms';
import { totpCode } from './totp-code';
import type { AppSupabaseClient } from './supabase';

export interface EntryServices {
	supabase: AppSupabaseClient;
	/** A null key name means the deployment's default key. */
	cipherFor: (keyName: string | null) => Promise<SecretCipher>;
	/** Google Cloud projects whose keys an entry of any organization may keep. */
	trustedProjects: readonly string[];
}

const text = (max: number) => v.pipe(v.string(), v.trim(), v.maxLength(max));

/** What was pasted or scanned, stored as one canonical `otpauth://` link; '' for none. */
const totpSchema = v.pipe(
	v.string(),
	v.trim(),
	v.maxLength(2048),
	v.rawTransform(({ dataset, addIssue, NEVER }) => {
		if (dataset.value === '') return '';
		const parsed = parseTotp(dataset.value);
		if (!parsed.ok) {
			addIssue({ message: parsed.message });
			return NEVER;
		}
		// The stored form spells out every setting and encodes the names: it can be longer.
		const link = toOtpauthUri(parsed.config);
		if (link.length > MAX_TOTP_LINK) {
			addIssue({ message: 'The 2FA link is too long: shorten the names in it.' });
			return NEVER;
		}
		return link;
	})
);

export const entryInputSchema = v.object({
	title: v.pipe(text(ENTRY_LIMITS.title), v.minLength(1, 'A title is required.')),
	url: v.union([v.literal(''), v.pipe(text(ENTRY_LIMITS.url), v.url('The URL is not valid.'))]),
	username: text(ENTRY_LIMITS.username),
	password: v.pipe(v.string(), v.maxLength(ENTRY_LIMITS.password)),
	note: v.pipe(v.string(), v.maxLength(ENTRY_LIMITS.note)),
	fields: v.pipe(
		v.array(
			v.object({
				label: v.pipe(
					text(ENTRY_LIMITS.fieldLabel),
					v.minLength(1, 'Every secret field needs a name.')
				),
				value: v.pipe(v.string(), v.maxLength(ENTRY_LIMITS.fieldValue))
			})
		),
		v.maxLength(ENTRY_LIMITS.fields)
	),
	/** On edit, '' keeps the stored key: like the password, it is never sent to the browser. */
	totp: v.optional(totpSchema, ''),
	removeTotp: v.optional(v.boolean(), false)
});

export type EntryInput = v.InferOutput<typeof entryInputSchema>;

export function readEntryForm(form: FormData): unknown {
	const labels = form.getAll('fieldLabel').map(String);
	const values = form.getAll('fieldValue').map(String);
	return {
		title: formText(form, 'title'),
		url: formText(form, 'url'),
		username: formText(form, 'username'),
		password: formText(form, 'password'),
		note: formText(form, 'note'),
		totp: formText(form, 'totp'),
		removeTotp: form.get('removeTotp') === 'on',
		fields: labels
			.map((label, index) => ({ label, value: values[index] ?? '' }))
			// Only a fully empty row is dropped: a value without a name must be refused, not lost.
			.filter((field) => field.label.trim() !== '' || field.value !== '')
	};
}

const toBlob = (input: EntryInput): SecretBlob => ({
	password: input.password,
	note: input.note,
	fields: input.fields,
	totp: input.removeTotp ? '' : input.totp
});

async function organizationKeyName(supabase: AppSupabaseClient, orgId: string) {
	const { data, error } = await supabase
		.from('organizations')
		.select('kms_key_name')
		.eq('id', orgId)
		.maybeSingle();
	if (error) throw error;
	if (!data) throw new DomainError('not_found');
	return data.kms_key_name;
}

/**
 * `entryId` lets a caller that may repeat itself (an import retried after a timeout) name the
 * entry in advance: the database refuses an id it has already seen.
 */
export async function createEntry(
	services: EntryServices,
	orgId: string,
	input: EntryInput,
	entryId: string = crypto.randomUUID()
): Promise<string> {
	const blob = toBlob(input);
	const cipher = await services.cipherFor(await organizationKeyName(services.supabase, orgId));
	const ciphertext = await cipher.encrypt(serializeBlob(blob), buildAad(entryId, 1));

	const { error } = await services.supabase.rpc('create_entry', {
		p_entry_id: entryId,
		p_org_id: orgId,
		p_title: input.title,
		p_url: input.url,
		p_username: input.username,
		p_field_labels: fieldLabelsOf(blob),
		p_has_note: blob.note !== '',
		p_ciphertext: ciphertext,
		p_key_name: cipher.keyName ?? undefined,
		p_has_totp: blob.totp !== ''
	});
	if (error) throw error;
	return entryId;
}

export async function entryExists(
	supabase: AppSupabaseClient,
	orgId: string,
	entryId: string
): Promise<boolean> {
	const { data, error } = await supabase
		.from('entries')
		.select('id')
		.eq('id', entryId)
		.eq('org_id', orgId)
		.maybeSingle();
	if (error) throw error;
	return data !== null;
}

type SecretAccess = 'secret.view' | 'secret.copy' | 'secret.edit';

/** Writes the audit row first, then decrypts: no plaintext exists without its log line. */
async function openSecret(
	services: EntryServices,
	entryId: string,
	action: SecretAccess,
	auditedField: string
): Promise<{ blob: SecretBlob; version: number; keyName: string | null }> {
	const { data, error } = await services.supabase
		.rpc('reveal_entry', { p_entry_id: entryId, p_action: action, p_field: auditedField })
		.single();
	if (error) throw error;

	const cipher = await services.cipherFor(data.key_name);
	const plaintext = await cipher.decrypt(data.ciphertext, buildAad(entryId, data.version));
	return { blob: parseBlob(plaintext), version: data.version, keyName: data.key_name };
}

export interface RevealedSecret {
	value: string;
	/** For a 2FA code: seconds it stays valid, out of a period of `period` seconds. */
	validFor?: number;
	period?: number;
}

export async function revealSecret(
	services: EntryServices,
	entryId: string,
	selector: SecretSelector,
	action: 'secret.view' | 'secret.copy'
): Promise<RevealedSecret | undefined> {
	const { data: entry, error } = await services.supabase
		.from('entries')
		.select('field_labels')
		.eq('id', entryId)
		.maybeSingle();
	if (error) throw error;
	if (!entry) throw new DomainError('not_found');

	const auditedField = describeSelector(selector, entry.field_labels);
	const { blob } = await openSecret(services, entryId, action, auditedField);
	if (selector.kind === 'totp') {
		const parsed = parseTotp(blob.totp);
		if (!parsed.ok) return undefined;
		const { code, validFor } = totpCode(parsed.config);
		return { value: code, validFor, period: parsed.config.period };
	}
	const value = selectSecret(blob, selector);
	return value === undefined ? undefined : { value };
}

export interface EditableSecrets extends Pick<SecretBlob, 'note' | 'fields'> {
	version: number;
}

export async function loadSecretsForEdit(
	services: EntryServices,
	entryId: string
): Promise<EditableSecrets> {
	const opened = await openSecret(services, entryId, 'secret.edit', 'note and fields');
	return { note: opened.blob.note, fields: opened.blob.fields, version: opened.version };
}

/**
 * The key an edited entry is encrypted with: its own, so that changing a key setting applies to
 * new entries only. A member can record any key by calling the database directly, so a key of a
 * project that is neither trusted nor the one of the organization's key is replaced by the key in
 * force: whoever controls that project could read what is typed here.
 */
async function keyForRewriting(
	services: EntryServices,
	entryId: string,
	storedKey: string | null
): Promise<string | null> {
	if (storedKey === null) return null;
	const project = projectOfKey(storedKey);
	if (services.trustedProjects.includes(project)) return storedKey;

	const { data: entry, error } = await services.supabase
		.from('entries')
		.select('org_id')
		.eq('id', entryId)
		.maybeSingle();
	if (error) throw error;
	if (!entry) throw new DomainError('not_found');

	const keyInForce = await organizationKeyName(services.supabase, entry.org_id);
	if (keyInForce !== null && projectOfKey(keyInForce) === project) return storedKey;

	console.warn('entry moved off a KMS key of an untrusted project', {
		entryId,
		from: storedKey,
		to: keyInForce ?? 'default key'
	});
	return keyInForce;
}

export interface EntryUpdate {
	input: EntryInput;
	/** The secret version the form was opened on: a later change by someone else is a conflict. */
	expectedVersion: number;
	/** False while the note and fields were never unlocked in the form: they are kept as stored. */
	replaceSecrets: boolean;
}

/** An empty password in the form means "keep the current one": it is never sent to the browser. */
export async function updateEntry(
	services: EntryServices,
	entryId: string,
	{ input, expectedVersion, replaceSecrets }: EntryUpdate
): Promise<void> {
	const current = await openSecret(services, entryId, 'secret.edit', 'save');
	if (current.version !== expectedVersion) throw new DomainError('version_conflict');

	const blob: SecretBlob = {
		password: input.password || current.blob.password,
		note: replaceSecrets ? input.note : current.blob.note,
		fields: replaceSecrets ? input.fields : current.blob.fields,
		totp: input.removeTotp ? '' : input.totp || current.blob.totp
	};
	const nextVersion = current.version + 1;
	const cipher = await services.cipherFor(
		await keyForRewriting(services, entryId, current.keyName)
	);
	const ciphertext = await cipher.encrypt(serializeBlob(blob), buildAad(entryId, nextVersion));

	const { error } = await services.supabase.rpc('update_entry', {
		p_entry_id: entryId,
		p_title: input.title,
		p_url: input.url,
		p_username: input.username,
		p_field_labels: fieldLabelsOf(blob),
		p_has_note: blob.note !== '',
		p_ciphertext: ciphertext,
		p_secret_version: nextVersion,
		p_key_name: cipher.keyName ?? undefined,
		p_has_totp: blob.totp !== ''
	});
	if (error) throw error;
}
