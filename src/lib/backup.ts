import * as v from 'valibot';
import { KMS_KEY_NAME_PATTERN, projectOfKey } from './kms-key';

export const BACKUP_FORMAT = 'openpwd-backup';
export const BACKUP_VERSION = 1;
/** A larger file is not read: parsing it would freeze the page. */
export const MAX_BACKUP_FILE_BYTES = 100_000_000;
/** What one request to restore may carry. */
export const MAX_RESTORE_ENTRIES = 500;

/** Characters as Postgres counts them: an emoji is one, not two. */
const charactersIn = (value: string): number => [...value].length;
const atMost = (limit: number) =>
	v.check((value: string) => charactersIn(value) <= limit, `Longer than ${limit} characters.`);

const ISO_TIMESTAMP = /^(\d{4}-\d\d-\d\d)T\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/;

/** `Date` turns 30 February into 1 March; Postgres refuses it, and the whole request with it. */
function isTimestamp(value: string): boolean {
	const day = ISO_TIMESTAMP.exec(value)?.[1];
	if (!day || Number.isNaN(Date.parse(value))) return false;
	const midnight = new Date(`${day}T00:00:00Z`);
	return !Number.isNaN(midnight.getTime()) && midnight.toISOString().startsWith(day);
}

const ciphertext = v.pipe(v.string(), v.minLength(1), v.maxLength(120_000));
const secretVersion = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2_147_483_647));
const timestamp = v.pipe(v.string(), v.check(isTimestamp, 'Not a date.'));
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

// Field names are the database's: entries are handed back to restore_entries() as they are. The
// website is not checked: refusing an entry for it would lose a password.
const entrySchema = v.object({
	id: v.pipe(v.string(), v.uuid()),
	title: v.pipe(v.string(), v.trim(), v.minLength(1, 'No title.'), atMost(120)),
	url: v.nullable(v.pipe(v.string(), atMost(2048))),
	username: v.nullable(v.pipe(v.string(), atMost(320))),
	field_labels: v.pipe(
		v.array(
			v.pipe(
				v.nullable(v.string()),
				v.transform((label) => label ?? '')
			)
		),
		v.maxLength(30)
	),
	has_note: v.boolean(),
	has_totp: v.optional(v.boolean(), false),
	secret_ciphertext: ciphertext,
	secret_version: secretVersion,
	kms_key_name: keyName,
	created_at: timestamp,
	updated_at: timestamp,
	versions: v.array(versionSchema)
});

const organizationSchema = v.object({
	id: v.pipe(v.string(), v.uuid()),
	name: v.string(),
	kms_key_name: v.optional(keyName, null),
	auto_join: v.optional(v.boolean(), false),
	slack_notify: v.optional(v.string(), 'off'),
	removed: v.optional(v.array(v.string()), [])
});

const backupSchema = v.object({
	format: v.literal(BACKUP_FORMAT),
	version: v.literal(BACKUP_VERSION),
	exported_at: timestamp,
	organization: organizationSchema,
	members: v.array(person),
	invites: v.array(person),
	entries: v.array(v.unknown())
});

export const restoreRequestSchema = v.object({
	entries: v.pipe(v.array(entrySchema), v.minLength(1), v.maxLength(MAX_RESTORE_ENTRIES))
});

export type BackupEntry = v.InferOutput<typeof entrySchema>;
export type Backup = Omit<v.InferOutput<typeof backupSchema>, 'entries'> & {
	entries: BackupEntry[];
	/** Entries that cannot be restored, and why. They do not stop the others. */
	refused: { title: string; reason: string }[];
};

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

/**
 * Google Cloud projects whose keys an entry may name. Whoever controls the key of an entry can
 * read what is typed into it later. Null where no Google key is used (local development).
 */
export type TrustedProjects = readonly string[] | null;

/** The first key of an entry, or of its earlier versions, that is in no trusted project. */
export const foreignKeyOf = (entry: BackupEntry, trusted: TrustedProjects): string | undefined =>
	trusted === null
		? undefined
		: [entry, ...entry.versions]
				.map((secret) => secret.kms_key_name)
				.find((name): name is string => name !== null && !trusted.includes(projectOfKey(name)));

const titleOf = (entry: unknown, index: number): string =>
	isRecord(entry) && typeof entry.title === 'string' && entry.title.trim() !== ''
		? entry.title.trim().slice(0, 120)
		: `Entry ${index + 1}`;

/** Each entry is judged by itself: one that cannot be restored must not cost all the others. */
function sortEntries(entries: readonly unknown[], trusted: TrustedProjects) {
	const accepted: BackupEntry[] = [];
	const refused: Backup['refused'] = [];
	for (const [index, candidate] of entries.entries()) {
		const parsed = v.safeParse(entrySchema, candidate);
		const foreignKey = parsed.success ? foreignKeyOf(parsed.output, trusted) : undefined;
		if (!parsed.success) {
			refused.push({ title: titleOf(candidate, index), reason: describeIssue(parsed.issues) });
		} else if (foreignKey) {
			const reason = `its key, ${foreignKey}, belongs to another Google Cloud project`;
			refused.push({ title: parsed.output.title, reason });
		} else accepted.push(parsed.output);
	}
	return { entries: accepted, refused };
}

export function parseBackup(text: string, trusted: TrustedProjects = null): ParsedBackup {
	const content = readJson(text);
	if (!isRecord(content) || content.format !== BACKUP_FORMAT) return { problem: NOT_A_BACKUP };
	if (typeof content.version === 'number' && content.version > BACKUP_VERSION) {
		return { problem: 'This backup was made by a newer version of OpenPwd.' };
	}

	const parsed = v.safeParse(backupSchema, content);
	if (!parsed.success) {
		return { problem: `This backup is damaged (${describeIssue(parsed.issues)}).` };
	}
	return { backup: { ...parsed.output, ...sortEntries(parsed.output.entries, trusted) } };
}

const slugOf = (name: string): string =>
	name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.slice(0, 60)
		.replace(/^-+|-+$/g, '') || 'organization';

export const backupFileName = (organizationName: string, exportedAt: Date): string =>
	`openpwd-${slugOf(organizationName)}-${exportedAt.toISOString().slice(0, 10)}.json`;
