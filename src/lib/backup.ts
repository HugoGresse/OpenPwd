import * as v from 'valibot';
import { KMS_KEY_NAME_PATTERN } from './kms-key';

export const BACKUP_FORMAT = 'openpwd-backup';
export const BACKUP_VERSION = 1;
/** A larger file is not read at all: it is not a backup, and parsing it would freeze the page. */
export const MAX_BACKUP_FILE_BYTES = 100_000_000;
/** What one request to restore may carry. A backup of any size is restored in several. */
export const MAX_RESTORE_ENTRIES = 500;
/** Vercel refuses a request body above 4.5 MB. */
const RESTORE_PART_CHARACTERS = 1_000_000;

const ciphertext = v.pipe(v.string(), v.minLength(1), v.maxLength(120_000));
const secretVersion = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2_147_483_647));
const timestamp = v.pipe(
	v.string(),
	v.check((value) => !Number.isNaN(Date.parse(value)), 'Not a date.')
);
const keyName = v.nullable(
	v.pipe(v.string(), v.maxLength(512), v.regex(KMS_KEY_NAME_PATTERN, 'Not a Cloud KMS key.'))
);
const person = v.object({ email: v.string(), role: v.string() });

const versionSchema = v.object({
	secret_version: secretVersion,
	secret_ciphertext: ciphertext,
	kms_key_name: keyName,
	replaced_at: timestamp
});

// Field names are the database's: entries are handed back to restore_entries() as they are.
const entrySchema = v.object({
	id: v.pipe(v.string(), v.uuid()),
	title: v.pipe(v.string(), v.minLength(1), v.maxLength(120)),
	url: v.nullable(v.pipe(v.string(), v.maxLength(2048))),
	username: v.nullable(v.pipe(v.string(), v.maxLength(320))),
	field_labels: v.pipe(v.array(v.string()), v.maxLength(30)),
	has_note: v.boolean(),
	secret_ciphertext: ciphertext,
	secret_version: secretVersion,
	kms_key_name: keyName,
	created_at: timestamp,
	updated_at: timestamp,
	versions: v.array(versionSchema)
});

const backupSchema = v.object({
	format: v.literal(BACKUP_FORMAT),
	version: v.literal(BACKUP_VERSION),
	exported_at: timestamp,
	organization: v.object({
		id: v.pipe(v.string(), v.uuid()),
		name: v.string(),
		kms_key_name: v.optional(keyName, null)
	}),
	members: v.array(person),
	invites: v.array(person),
	entries: v.array(entrySchema)
});

export const restoreRequestSchema = v.object({
	entries: v.pipe(v.array(entrySchema), v.minLength(1), v.maxLength(MAX_RESTORE_ENTRIES))
});

export type Backup = v.InferOutput<typeof backupSchema>;
export type BackupEntry = v.InferOutput<typeof entrySchema>;

export type ParsedBackup = { backup: Backup; problem?: undefined } | { problem: string };

const NOT_A_BACKUP = 'This file is not an OpenPwd backup.';

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function readJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

export const describeIssue = (issues: readonly v.BaseIssue<unknown>[]): string => {
	const [issue] = issues;
	return `${v.getDotPath(issue) ?? 'file'}: ${issue.message}`;
};

export function parseBackup(text: string): ParsedBackup {
	const content = readJson(text);
	if (!isRecord(content) || content.format !== BACKUP_FORMAT) return { problem: NOT_A_BACKUP };
	if (typeof content.version === 'number' && content.version > BACKUP_VERSION) {
		return { problem: 'This backup was made by a newer version of OpenPwd.' };
	}

	const parsed = v.safeParse(backupSchema, content);
	if (parsed.success) return { backup: parsed.output };
	return { problem: `This backup is damaged (${describeIssue(parsed.issues)}).` };
}

/**
 * Splits the entries of a backup into parts that each fit in one request. An entry larger than
 * a part travels alone.
 */
export function splitForRestore(
	entries: readonly BackupEntry[],
	maxCharacters = RESTORE_PART_CHARACTERS,
	maxEntries = MAX_RESTORE_ENTRIES
): BackupEntry[][] {
	const parts: BackupEntry[][] = [];
	let part: BackupEntry[] = [];
	let size = 0;

	for (const entry of entries) {
		const entrySize = JSON.stringify(entry).length;
		if (part.length > 0 && (part.length >= maxEntries || size + entrySize > maxCharacters)) {
			parts.push(part);
			part = [];
			size = 0;
		}
		part.push(entry);
		size += entrySize;
	}
	if (part.length > 0) parts.push(part);
	return parts;
}

const slugOf = (name: string): string =>
	name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 60) || 'organization';

export const backupFileName = (organizationName: string, exportedAt: Date): string =>
	`openpwd-${slugOf(organizationName)}-${exportedAt.toISOString().slice(0, 10)}.json`;
