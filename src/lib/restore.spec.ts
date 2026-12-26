import { describe, expect, it } from 'vitest';
import type { BackupEntry } from './backup';
import { restoreBackup, shortenHistory, splitForRestore, type PartResult } from './restore';

const version = (number: number, size = 10) => ({
	secret_version: number,
	secret_ciphertext: 'x'.repeat(size),
	kms_key_name: null,
	replaced_at: '2026-12-02T10:00:00+00:00'
});

const entry = (title: string, versions: BackupEntry['versions'] = []): BackupEntry => ({
	id: '00000000-0000-4000-8000-0000000000e1',
	title,
	url: null,
	username: null,
	field_labels: [],
	has_note: false,
	has_totp: false,
	secret_ciphertext: 'now',
	secret_version: versions.length + 1,
	kms_key_name: null,
	created_at: '2026-12-01T10:00:00+00:00',
	updated_at: '2026-12-02T10:00:00+00:00',
	versions
});

const sizeOf = (value: unknown) => JSON.stringify(value).length;
const everything = (part: BackupEntry[]): Promise<PartResult> =>
	Promise.resolve({ restored: part.length, existing: 0, elsewhere: 0 });

describe('splitForRestore', () => {
	const entries = ['a', 'b', 'c', 'd', 'e'].map((title) => entry(title));
	const size = sizeOf(entries[0]);

	it('keeps every entry, in order', () => {
		expect(splitForRestore(entries, size * 2).flat()).toEqual(entries);
	});

	it('starts a new part when the next entry would not fit', () => {
		expect(splitForRestore(entries, size * 2).map((part) => part.length)).toEqual([2, 2, 1]);
	});

	it('limits how many entries a part holds', () => {
		expect(splitForRestore(entries, size * 100, 3).map((part) => part.length)).toEqual([3, 2]);
	});

	it('sends an entry larger than a part alone rather than dropping it', () => {
		expect(splitForRestore(entries, 1).map((part) => part.length)).toEqual([1, 1, 1, 1, 1]);
	});

	it('makes no request for an empty backup', () => {
		expect(splitForRestore([])).toEqual([]);
	});
});

describe('shortenHistory', () => {
	const edited = entry('Edited', [version(3, 100), version(1, 100), version(2, 100)]);

	it('leaves an entry that fits as it is', () => {
		expect(shortenHistory(edited, sizeOf(edited))).toBe(edited);
	});

	it('drops the oldest versions until the entry fits, and never the current secret', () => {
		const shorter = shortenHistory(edited, sizeOf(edited) - 1);

		expect(shorter.versions.map((kept) => kept.secret_version)).toEqual([2, 3]);
		expect(shorter.secret_ciphertext).toBe('now');
		expect(sizeOf(shorter)).toBeLessThan(sizeOf(edited));
	});
});

describe('restoreBackup', () => {
	// Large enough for each to travel in a part of its own.
	const large = (title: string) =>
		entry(
			title,
			Array.from({ length: 6 }, (_, index) => version(index + 1, 100_000))
		);

	it('adds up what each part answered', async () => {
		const outcome = await restoreBackup([large('a'), large('b')], {
			send: () => Promise.resolve({ restored: 1, existing: 2, elsewhere: 3 })
		});

		expect(outcome).toMatchObject({ restored: 2, existing: 4, elsewhere: 6, failed: [] });
	});

	it('carries on after a part that is refused, and names what it held', async () => {
		const outcome = await restoreBackup([large('a'), large('bad'), large('c')], {
			send: (part) =>
				part[0].title === 'bad' ? Promise.resolve({ problem: 'Refused.' }) : everything(part)
		});

		expect(outcome.restored).toBe(2);
		expect(outcome.failed).toEqual([{ titles: ['bad'], problem: 'Refused.' }]);
		expect(outcome.stopped).toBeUndefined();
	});

	it.each(['signed-out', 'unreachable'] as const)('stops when it is %s', async (reason) => {
		const sent: string[] = [];
		const outcome = await restoreBackup([large('a'), large('b'), large('c')], {
			send: (part) => {
				sent.push(part[0].title);
				return part[0].title === 'b' ? Promise.resolve(reason) : everything(part);
			}
		});

		expect(outcome).toMatchObject({ restored: 1, stopped: reason });
		expect(sent).toEqual(['a', 'b']);
	});

	it('sends nothing more once the page was left', async () => {
		const leaving = new AbortController();
		const outcome = await restoreBackup([large('a'), large('b')], {
			signal: leaving.signal,
			send: (part) => {
				leaving.abort();
				return everything(part);
			}
		});

		expect(outcome).toMatchObject({ restored: 1, stopped: 'left' });
	});

	it('restores an entry whose history is too large for a request, and the ones after it', async () => {
		const huge = entry(
			'Certificates',
			Array.from({ length: 52 }, (_, index) => version(index + 1, 87_516))
		);
		const sizes: number[] = [];
		const outcome = await restoreBackup([huge, entry('Mail')], {
			send: (part) => {
				sizes.push(sizeOf({ entries: part }));
				return everything(part);
			}
		});

		expect(outcome).toMatchObject({ restored: 2, shortened: ['Certificates'] });
		expect(Math.max(...sizes)).toBeLessThan(4_500_000);
	});
});
