import * as v from 'valibot';

export const BACKUP_FORMAT = 'openpwd-backup';
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_ENTRIES = 5000;
/** Vercel refuses a request body above 4.5 MB. */
export const MAX_BACKUP_BYTES = 4_000_000;

const ciphertext = v.pipe(v.string(), v.minLength(1), v.maxLength(120_000));
const secretVersion = v.pipe(v.number(), v.integer(), v.minValue(1));
const person = v.object({ email: v.string(), role: v.string() });

const versionSchema = v.object({
	secret_version: secretVersion,
	secret_ciphertext: ciphertext,
	kms_key_name: v.nullable(v.string()),
	replaced_at: v.string()
});

// Field names are the database's: the file is handed back to restore_entries() as it is.
const entrySchema = v.object({
	id: v.pipe(v.string(), v.uuid()),
	title: v.pipe(v.string(), v.minLength(1), v.maxLength(120)),
	url: v.nullable(v.pipe(v.string(), v.maxLength(2048))),
	username: v.nullable(v.pipe(v.string(), v.maxLength(320))),
	field_labels: v.pipe(v.array(v.string()), v.maxLength(30)),
	has_note: v.boolean(),
	secret_ciphertext: ciphertext,
	secret_version: secretVersion,
	kms_key_name: v.nullable(v.string()),
	created_at: v.string(),
	updated_at: v.string(),
	versions: v.array(versionSchema)
});

const backupSchema = v.object({
	format: v.literal(BACKUP_FORMAT),
	version: v.literal(BACKUP_VERSION),
	exported_at: v.string(),
	organization: v.object({ id: v.string(), name: v.string() }),
	members: v.array(person),
	invites: v.array(person),
	entries: v.pipe(v.array(entrySchema), v.maxLength(MAX_BACKUP_ENTRIES))
});

export type Backup = v.InferOutput<typeof backupSchema>;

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

export function parseBackup(text: string): ParsedBackup {
	const content = readJson(text);
	if (!isRecord(content) || content.format !== BACKUP_FORMAT) return { problem: NOT_A_BACKUP };
	if (typeof content.version === 'number' && content.version > BACKUP_VERSION) {
		return { problem: 'This backup was made by a newer version of OpenPwd.' };
	}

	const parsed = v.safeParse(backupSchema, content);
	if (parsed.success) return { backup: parsed.output };

	const [issue] = parsed.issues;
	const where = v.getDotPath(issue) ?? 'file';
	return { problem: `This backup is damaged (${where}: ${issue.message}).` };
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
