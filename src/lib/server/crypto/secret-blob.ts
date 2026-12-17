import * as v from 'valibot';
import { CipherError } from './cipher';

const fieldSchema = v.object({
	label: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(60)),
	value: v.pipe(v.string(), v.maxLength(4000))
});

const blobSchema = v.object({
	password: v.pipe(v.string(), v.maxLength(1000)),
	note: v.pipe(v.string(), v.maxLength(10_000)),
	fields: v.pipe(v.array(fieldSchema), v.maxLength(30)),
	/** An `otpauth://totp/…` link, or '' when the entry has no two-factor key. */
	totp: v.optional(v.pipe(v.string(), v.maxLength(2048)), '')
});

export type SecretField = v.InferOutput<typeof fieldSchema>;
export type SecretBlob = v.InferOutput<typeof blobSchema>;

export type SecretSelector =
	{ kind: 'password' } | { kind: 'note' } | { kind: 'totp' } | { kind: 'field'; index: number };

export const buildAad = (entryId: string, version: number): string =>
	`openpwd/entry/${entryId}/v${version}`;

/** Like parseBlob, the error never quotes its input: a 500 is logged with its error. */
export function serializeBlob(blob: SecretBlob): Uint8Array {
	const checked = v.safeParse(blobSchema, blob);
	if (!checked.success) throw new Error('Entry secrets do not fit the stored format');
	return new TextEncoder().encode(JSON.stringify(checked.output));
}

/** Parser errors quote their input: they are swallowed so that no plaintext reaches a log. */
export function parseBlob(bytes: Uint8Array): SecretBlob {
	try {
		return v.parse(blobSchema, JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
	} catch {
		throw new CipherError('corrupt', 'Decrypted secret is not a valid entry');
	}
}

export function parseSelector(raw: string): SecretSelector | undefined {
	if (raw === 'password' || raw === 'note' || raw === 'totp') return { kind: raw };
	const match = /^field:(\d{1,2})$/.exec(raw);
	return match ? { kind: 'field', index: Number(match[1]) } : undefined;
}

/** Not for `totp`: its key never leaves the server, only codes made from it (`totpCode`). */
export function selectSecret(
	blob: SecretBlob,
	selector: Exclude<SecretSelector, { kind: 'totp' }>
): string | undefined {
	if (selector.kind === 'password') return blob.password;
	if (selector.kind === 'note') return blob.note;
	return blob.fields[selector.index]?.value;
}

export function describeSelector(selector: SecretSelector, fieldLabels: readonly string[]): string {
	if (selector.kind === 'totp') return '2FA code';
	if (selector.kind !== 'field') return selector.kind;
	return `field: ${fieldLabels[selector.index] ?? selector.index}`;
}

export const fieldLabelsOf = (blob: SecretBlob): string[] =>
	blob.fields.map((field) => field.label);
