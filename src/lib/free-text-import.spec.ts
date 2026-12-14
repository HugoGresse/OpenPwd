import { describe, expect, it } from 'vitest';
import { entryProblem, parseFreeText, type FreeTextEntry } from './free-text-import';
import { MAX_IMPORT_ROWS } from './import';

const entry = (fields: Partial<FreeTextEntry>): FreeTextEntry => ({
	title: '',
	url: '',
	username: '',
	password: '',
	note: '',
	fields: [],
	...fields
});

describe('parseFreeText', () => {
	it('reads labelled lines in English and French, one entry per paragraph', () => {
		const text = [
			'Banque',
			'Site : https://bank.example/login',
			'Identifiant : tresorier',
			'Mot de passe : s3cr:et pass',
			'',
			'',
			'Mail asso',
			'login=contact@example.org',
			'mdp=hunter2',
			'Code PIN : 1234'
		].join('\n');

		expect(parseFreeText(text).entries).toEqual([
			entry({
				title: 'Banque',
				url: 'https://bank.example/login',
				username: 'tresorier',
				password: 's3cr:et pass'
			}),
			entry({
				title: 'Mail asso',
				username: 'contact@example.org',
				password: 'hunter2',
				fields: [{ label: 'Code PIN', value: '1234' }]
			})
		]);
	});

	it('guesses unlabelled lines from what they look like', () => {
		const text = ['Wiki', 'wiki.example.org', 'jo@example.org', 'Sup3r:Pass', 'ask Jo first'].join(
			'\n'
		);

		expect(parseFreeText(text).entries).toEqual([
			entry({
				title: 'Wiki',
				url: 'wiki.example.org',
				username: 'jo@example.org',
				password: 'Sup3r:Pass',
				note: 'ask Jo first'
			})
		]);
	});

	it('reads a paragraph of one-line entries as several entries', () => {
		const text = ['- Bank : jo / s3cret', '- Mail: ann@example.org | hunter 2'].join('\n');

		expect(parseFreeText(text).entries).toEqual([
			entry({ title: 'Bank', username: 'jo', password: 's3cret' }),
			entry({ title: 'Mail', username: 'ann@example.org', password: 'hunter 2' })
		]);
	});

	it('keeps a paragraph together when its lines are not complete entries', () => {
		const text = ['Hosting : ovh.com', 'user / pass'].join('\n');

		expect(parseFreeText(text).entries).toEqual([
			entry({ title: 'Hosting', url: 'ovh.com', username: 'user', password: 'pass' })
		]);
	});

	it('keeps a second password as a named field instead of dropping it', () => {
		const text = ['Router', 'password: admin1', 'Password: wifi2'].join('\n');

		expect(parseFreeText(text).entries).toEqual([
			entry({
				title: 'Router',
				password: 'admin1',
				fields: [{ label: 'Password', value: 'wifi2' }]
			})
		]);
	});

	it('names an entry after its website when the text gives no title', () => {
		const text = ['https://www.shop.example/account', 'login: jo', 'pwd: x'].join('\n');

		expect(parseFreeText(text).entries[0]?.title).toBe('shop.example');
	});

	it('leaves out what exceeds one import and says how much', () => {
		const text = Array.from(
			{ length: MAX_IMPORT_ROWS + 3 },
			(_, i) => `Site ${i}\npwd: p${i}`
		).join('\n\n');

		const result = parseFreeText(text);

		expect(result.entries).toHaveLength(MAX_IMPORT_ROWS);
		expect(result.overflow).toBe(3);
	});
});

describe('entryProblem', () => {
	it.each<[Partial<FreeTextEntry>, string | undefined]>([
		[{ title: 'Bank', password: 'x' }, undefined],
		[{ password: 'x' }, 'Missing title'],
		[{ title: 'Bank' }, 'Missing password'],
		[{ title: 'Bank', password: 'x', url: 'not an address' }, 'The website is not a valid address'],
		[{ title: 'Bank', password: 'x', fields: [{ label: ' ', value: 'y' }] }, 'A field has no name']
	])('reports %o as %s', (fields, expected) => {
		expect(entryProblem(entry(fields))).toBe(expected);
	});
});
