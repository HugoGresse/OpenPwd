import { describe, expect, it } from 'vitest';
import { backupFileName, parseBackup, splitForRestore } from './backup';

const entry = {
	id: '00000000-0000-4000-8000-0000000000e1',
	title: 'Bank portal',
	url: 'https://bank.example',
	username: null,
	field_labels: ['PIN'],
	has_note: true,
	secret_ciphertext: 'bank-v2',
	secret_version: 2,
	kms_key_name: null,
	created_at: '2026-12-01T10:00:00+00:00',
	updated_at: '2026-12-02T10:00:00+00:00',
	versions: [
		{
			secret_version: 1,
			secret_ciphertext: 'bank-v1',
			kms_key_name: null,
			replaced_at: '2026-12-02T10:00:00+00:00'
		}
	]
};

const backup = {
	format: 'openpwd-backup',
	version: 1,
	exported_at: '2026-12-14T18:00:00+00:00',
	organization: {
		id: '10000000-0000-4000-8000-000000000001',
		name: 'Treasury',
		kms_key_name: null
	},
	members: [{ email: 'alice@example.org', role: 'owner' }],
	invites: [],
	entries: [entry]
};

const parse = (content: unknown) => parseBackup(JSON.stringify(content));

describe('parseBackup', () => {
	it('reads a backup as the database wrote it', () => {
		expect(parse(backup)).toEqual({ backup });
	});

	it('ignores what a later version of the format may add', () => {
		const parsed = parse({ ...backup, audit_log: [], entries: [{ ...entry, color: 'red' }] });

		expect(parsed).toEqual({ backup });
	});

	it.each([
		['text that is not JSON', 'title,password\nBank,hunter2'],
		['JSON of another kind', JSON.stringify({ entries: [] })],
		['a list', JSON.stringify([backup])]
	])('refuses %s', (_, text) => {
		expect(parseBackup(text)).toEqual({ problem: 'This file is not an OpenPwd backup.' });
	});

	it('refuses a backup of a newer format instead of reading half of it', () => {
		expect(parse({ ...backup, version: 2 })).toEqual({
			problem: 'This backup was made by a newer version of OpenPwd.'
		});
	});

	it('says where a damaged backup is wrong', () => {
		const parsed = parse({ ...backup, entries: [entry, { ...entry, secret_version: 0 }] });

		expect(parsed.problem).toContain('entries.1.secret_version');
	});

	it('refuses an entry without its ciphertext', () => {
		const parsed = parse({ ...backup, entries: [{ ...entry, secret_ciphertext: '' }] });

		expect(parsed.problem).toContain('entries.0.secret_ciphertext');
	});

	it('refuses a date that cannot be read, which would otherwise fail in the database', () => {
		const parsed = parse({ ...backup, entries: [{ ...entry, created_at: '14/12/2026 at noon' }] });

		expect(parsed.problem).toContain('entries.0.created_at');
	});

	it('refuses a key that is not a Cloud KMS key', () => {
		const parsed = parse({
			...backup,
			entries: [{ ...entry, kms_key_name: 'https://evil.example/key' }]
		});

		expect(parsed.problem).toContain('entries.0.kms_key_name');
	});

	it('reads the key of an organization that had its own', () => {
		const keyName = 'projects/p/locations/europe-west1/keyRings/ring/cryptoKeys/board';
		const parsed = parse({
			...backup,
			organization: { ...backup.organization, kms_key_name: keyName }
		});

		expect(parsed).toMatchObject({ backup: { organization: { kms_key_name: keyName } } });
	});
});

describe('splitForRestore', () => {
	const entries = Array.from({ length: 5 }, (_, index) => ({ ...entry, title: `Entry ${index}` }));
	const entrySize = JSON.stringify(entries[0]).length;

	it('keeps every entry, in order', () => {
		expect(splitForRestore(entries, entrySize * 2).flat()).toEqual(entries);
	});

	it('starts a new part when the next entry would not fit', () => {
		const sizes = splitForRestore(entries, entrySize * 2).map((part) => part.length);

		expect(sizes).toEqual([2, 2, 1]);
	});

	it('limits how many entries a part holds', () => {
		const sizes = splitForRestore(entries, entrySize * 100, 3).map((part) => part.length);

		expect(sizes).toEqual([3, 2]);
	});

	it('sends an entry larger than a part alone rather than dropping it', () => {
		expect(splitForRestore(entries, 1).map((part) => part.length)).toEqual([1, 1, 1, 1, 1]);
	});

	it('makes no request for an empty backup', () => {
		expect(splitForRestore([])).toEqual([]);
	});
});

describe('backupFileName', () => {
	const date = new Date('2026-12-14T23:30:00Z');

	it('names the organization and the day', () => {
		expect(backupFileName('Trésorerie & Co.', date)).toBe('openpwd-tresorerie-co-2026-12-14.json');
	});

	it('falls back when the name has no usable character', () => {
		expect(backupFileName('日本', date)).toBe('openpwd-organization-2026-12-14.json');
	});
});
