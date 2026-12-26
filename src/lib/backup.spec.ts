import { describe, expect, it } from 'vitest';
import { backupFileName, foreignKeyOf, parseBackup } from './backup';

const entry = {
	id: '00000000-0000-4000-8000-0000000000e1',
	title: 'Bank portal',
	url: 'https://bank.example',
	username: null,
	field_labels: ['PIN'],
	has_note: true,
	has_totp: true,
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
		kms_key_name: null,
		auto_join: true,
		slack_notify: 'copy',
		removed: ['bob@example.org']
	},
	members: [{ email: 'alice@example.org', role: 'owner' }],
	invites: [],
	entries: [entry]
};

const parse = (content: unknown) => parseBackup(JSON.stringify(content));

/** What parseBackup() says of one entry, put after a good one. */
const parseEntry = (changes: Record<string, unknown>) => {
	const parsed = parse({ ...backup, entries: [entry, { ...entry, ...changes }] });
	if (parsed.problem !== undefined) throw new Error(parsed.problem);
	return parsed.backup;
};

describe('parseBackup', () => {
	it('reads a backup as the database wrote it', () => {
		expect(parse(backup)).toEqual({ backup: { ...backup, refused: [] } });
	});

	it('ignores what a later version of the format may add', () => {
		const parsed = parse({ ...backup, audit_log: [], entries: [{ ...entry, color: 'red' }] });

		expect(parsed).toEqual({ backup: { ...backup, refused: [] } });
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
		expect(parse({ ...backup, members: 'none' }).problem).toContain('members');
	});

	it.each([
		['a version below 1', { secret_version: 0 }, 'secret_version'],
		['no ciphertext', { secret_ciphertext: '' }, 'secret_ciphertext'],
		['a blank title', { title: '   ' }, 'title'],
		['a date that is not one', { created_at: '14/12/2026 at noon' }, 'created_at'],
		['a day that does not exist', { updated_at: '2026-02-30T00:00:00Z' }, 'updated_at'],
		['a key outside Cloud KMS', { kms_key_name: 'https://evil.example/key' }, 'kms_key_name']
	])('refuses an entry with %s, and keeps the others', (_, changes, field) => {
		const parsed = parseEntry(changes);

		expect(parsed.entries).toEqual([entry]);
		expect(parsed.refused).toHaveLength(1);
		expect(parsed.refused[0].reason).toContain(field);
	});

	it('counts the characters of a title like the database: an emoji is one', () => {
		expect(parseEntry({ title: '🔑'.repeat(120) }).refused).toEqual([]);
		expect(parseEntry({ title: '🔑'.repeat(121) }).refused).toHaveLength(1);
	});

	it('keeps an entry whose field label is missing', () => {
		expect(parseEntry({ field_labels: [null] }).entries[1].field_labels).toEqual(['']);
	});

	it('reads dates as Postgres writes them', () => {
		expect(parseEntry({ created_at: '2028-02-29T23:59:59.123456+00:00' }).refused).toEqual([]);
	});

	it('takes an entry without the 2FA flag as having no 2FA key', () => {
		expect(parseEntry({ has_totp: undefined }).entries[1].has_totp).toBe(false);
	});
});

describe('keys of other Google Cloud projects', () => {
	const key = (project: string) =>
		`projects/${project}/locations/europe-west1/keyRings/ring/cryptoKeys/vault`;
	const ours = { ...entry, kms_key_name: key('ours') };
	const planted = { ...entry, title: 'Planted', kms_key_name: key('mallory') };

	it('refuses an entry under a key someone else controls, and keeps the others', () => {
		const text = JSON.stringify({ ...backup, entries: [ours, planted] });
		const parsed = parseBackup(text, ['ours']);

		expect(parsed).toMatchObject({
			backup: { entries: [ours], refused: [{ title: 'Planted' }] }
		});
	});

	it('looks at earlier versions too', () => {
		const versions = [{ ...entry.versions[0], kms_key_name: key('mallory') }];

		expect(foreignKeyOf({ ...ours, versions }, ['ours'])).toBe(key('mallory'));
	});

	it('accepts any key where Google keys are not used', () => {
		expect(foreignKeyOf(planted, null)).toBeUndefined();
	});
});

describe('backupFileName', () => {
	const date = new Date('2026-12-14T23:30:00Z');

	it('names the organization and the day', () => {
		expect(backupFileName('Trésorerie & Co.', date)).toBe('openpwd-tresorerie-co-2026-12-14.json');
	});

	it('does not end on a dash when a long name is cut', () => {
		const name = `${'a'.repeat(59)} b`;

		expect(backupFileName(name, date)).toBe(`openpwd-${'a'.repeat(59)}-2026-12-14.json`);
	});

	it('falls back when the name has no usable character', () => {
		expect(backupFileName('日本', date)).toBe('openpwd-organization-2026-12-14.json');
	});
});
