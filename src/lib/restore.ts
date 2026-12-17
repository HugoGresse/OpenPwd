import { MAX_RESTORE_ENTRIES, type BackupEntry } from './backup';

/** Vercel refuses a request body above 4.5 MB. */
const PART_CHARACTERS = 1_000_000;
const LARGEST_REQUEST_CHARACTERS = 4_000_000;

export interface PartCounts {
	restored: number;
	/** Already in this organization. */
	existing: number;
	/** Not restored because another organization holds the entry. */
	elsewhere: number;
}

/** `signed-out` and `unreachable` would meet every later part too: they end the restore. */
export type PartResult = PartCounts | { problem: string } | 'signed-out' | 'unreachable';

export interface RestoreOutcome extends PartCounts {
	/** Titles that were not restored, with what the server answered. */
	failed: { titles: string[]; problem: string }[];
	/** Titles restored without their oldest earlier versions, too large to send. */
	shortened: string[];
	stopped?: 'signed-out' | 'unreachable' | 'left';
}

export interface RestoreOptions {
	send: (entries: BackupEntry[]) => Promise<PartResult>;
	onPart?: (part: number, of: number) => void;
	signal?: AbortSignal;
}

const sizeOf = (entry: BackupEntry): number => JSON.stringify(entry).length;

/** An entry must fit in one request with its history: the oldest versions are what can go. */
export function shortenHistory(
	entry: BackupEntry,
	limit = LARGEST_REQUEST_CHARACTERS
): BackupEntry {
	let excess = sizeOf(entry) - limit;
	if (excess <= 0) return entry;

	const versions = entry.versions.toSorted((a, b) => a.secret_version - b.secret_version);
	while (excess > 0 && versions.length > 0) {
		excess -= JSON.stringify(versions.shift()).length + 1;
	}
	return { ...entry, versions };
}

/** Parts that each fit in one request. An entry larger than a part travels alone. */
export function splitForRestore(
	entries: readonly BackupEntry[],
	maxCharacters = PART_CHARACTERS,
	maxEntries = MAX_RESTORE_ENTRIES
): BackupEntry[][] {
	const parts: BackupEntry[][] = [];
	let part: BackupEntry[] = [];
	let size = 0;

	for (const entry of entries) {
		const entrySize = sizeOf(entry);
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

/**
 * Sends a backup part by part. A part that is refused does not stop the ones after it, and
 * sending a part again restores nothing twice: a restore that stopped is simply repeated.
 */
export async function restoreBackup(
	entries: readonly BackupEntry[],
	{ send, onPart, signal }: RestoreOptions
): Promise<RestoreOutcome> {
	const outcome: RestoreOutcome = {
		restored: 0,
		existing: 0,
		elsewhere: 0,
		failed: [],
		shortened: []
	};
	const fitting = entries.map((entry) => {
		const shorter = shortenHistory(entry);
		if (shorter !== entry) outcome.shortened.push(entry.title);
		return shorter;
	});

	const parts = splitForRestore(fitting);
	for (const [index, part] of parts.entries()) {
		if (signal?.aborted) return { ...outcome, stopped: 'left' };
		onPart?.(index + 1, parts.length);

		const result = await send(part);
		if (typeof result === 'string') return { ...outcome, stopped: result };
		if ('problem' in result) {
			outcome.failed.push({ titles: part.map((entry) => entry.title), problem: result.problem });
			continue;
		}
		outcome.restored += result.restored;
		outcome.existing += result.existing;
		outcome.elsewhere += result.elsewhere;
	}
	return outcome;
}
