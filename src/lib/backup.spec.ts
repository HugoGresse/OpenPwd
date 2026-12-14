import { describe, expect, it } from 'vitest';
import { backupFileName, MAX_BACKUP_ENTRIES, parseBackup } from './backup';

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
	organization: { id: '10000000-0000-4000-8000-000000000001', name: 'Treasury' },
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

	it('refuses more entries than one restore accepts', () => {
		const entries = Array.from({ length: MAX_BACKUP_ENTRIES + 1 }, () => entry);

		expect(parse({ ...backup, entries }).problem).toContain('entries');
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
