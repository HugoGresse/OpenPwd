import { ENTRY_LIMITS } from './entry-limits';
import { coreColumnOf, MAX_IMPORT_ROWS, normaliseUrl, type CoreColumn } from './import';

export interface FreeTextEntry {
	title: string;
	url: string;
	username: string;
	password: string;
	note: string;
	fields: { label: string; value: string }[];
	/** The password was picked among unlabelled words: the member must look at it. */
	guessed: boolean;
}

/** An entry under review. The id makes a repeated import harmless: it is only saved once. */
export type ReviewedEntry = FreeTextEntry & { id: string };

export interface FreeTextResult {
	entries: FreeTextEntry[];
	/** Entries found beyond the limit of one import, left out of `entries`. */
	overflow: number;
}

const LABELLED = /^([^:=\t]{1,40}?)\s*[:=](\s*)(.*)$/;
const FIELD_NAME = /^\p{L}[\p{L}\p{N} '’._/-]*$/u;
const BULLET = /^\s*(?:[-–—•*]|\d{1,3}[.)])\s+/;
const EMAIL = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;
const HOST = String.raw`(?:(?:[a-z0-9-]+\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d{2,5})?`;
const WEB_ADDRESS = new RegExp(String.raw`^(?:https?://\S+|${HOST}(?:[/?#]\S*)?)$`, 'i');
const USER_AND_PASSWORD = /^(\S+)\s+[/|]\s+(\S.*)$/;

const emptyEntry = (): FreeTextEntry => ({
	title: '',
	url: '',
	username: '',
	password: '',
	note: '',
	fields: [],
	guessed: false
});

const addNote = (entry: FreeTextEntry, line: string) => {
	entry.note = entry.note ? `${entry.note}\n${line}` : line;
};

/**
 * A lone word after the title. Notes often read "title, login, password" on three lines: the
 * first word is kept as the password until a second one shows it was the login.
 */
function takeWord(entry: FreeTextEntry, word: string): void {
	if (!entry.password) {
		entry.password = word;
		entry.guessed = true;
	} else if (entry.guessed && !entry.username) {
		entry.username = entry.password;
		entry.password = word;
	} else addNote(entry, word);
}

/** Files a piece of text that carries no label, by what it looks like. */
function absorb(entry: FreeTextEntry, raw: string): void {
	const text = raw.trim();
	if (text === '') return;

	const pair = USER_AND_PASSWORD.exec(text);
	if (pair?.[1] && pair[2] && !entry.username && !entry.password) {
		entry.username = pair[1];
		entry.password = pair[2].trim();
	} else if (EMAIL.test(text) && !entry.username) entry.username = text;
	else if (!EMAIL.test(text) && WEB_ADDRESS.test(text) && !entry.url) entry.url = text;
	else if (!entry.title) entry.title = text;
	else if (!/\s/.test(text)) takeWord(entry, text);
	else addNote(entry, text);
}

/** A password named as such wins over a word that was only guessed to be one. */
function setPassword(entry: FreeTextEntry, label: string, value: string): void {
	if (entry.password === '') entry.password = value;
	else if (!entry.guessed) entry.fields.push({ label, value });
	else {
		if (entry.username) addNote(entry, entry.password);
		else entry.username = entry.password;
		entry.password = value;
		entry.guessed = false;
	}
}

function setColumn(
	entry: FreeTextEntry,
	column: Exclude<CoreColumn, 'totp'>,
	label: string,
	value: string
): void {
	if (value === '') return;
	if (column === 'note') addNote(entry, value);
	else if (column === 'password') setPassword(entry, label, value);
	else if (entry[column] === '') entry[column] = value;
	else entry.fields.push({ label, value });
}

function readLine(entry: FreeTextEntry, rawLine: string, isFirst: boolean): void {
	const line = rawLine.replace(BULLET, '').trim();
	const labelled = LABELLED.exec(line);
	const label = labelled?.[1]?.trim() ?? '';
	const value = labelled?.[3]?.trim() ?? '';
	// Free text never sets up 2FA codes: a "2FA:" line, or an otpauth:// link, is read as before.
	const known = coreColumnOf(label);
	const column = known === 'totp' ? undefined : known;
	// "https://x" and a password such as "Sup3r:Pass" hold a colon without naming a field: an
	// unknown name only counts when it reads like one and a space or the line end follows.
	const namesField =
		column !== undefined ||
		(FIELD_NAME.test(label) && (labelled?.[2] !== '' || value === '') && !value.startsWith('//'));
	if (!labelled || !namesField) {
		absorb(entry, line);
		return;
	}

	// "Mail: ann@example.org / s3cret" opens an entry called Mail: before a login and its
	// password, the first word is a title even when it is also the name of a column.
	const opensEntry = isFirst && !entry.title && (!column || USER_AND_PASSWORD.test(value));
	if (opensEntry) {
		entry.title = label;
		absorb(entry, value);
	} else if (column) setColumn(entry, column, label, value);
	else if (value === '') absorb(entry, label);
	else entry.fields.push({ label, value });
}

const hostOf = (address: string): string => {
	const { url, problem } = normaliseUrl(address);
	return problem ? '' : new URL(url).hostname.replace(/^www\./, '');
};

function readBlock(lines: readonly string[]): FreeTextEntry {
	const entry = emptyEntry();
	lines.forEach((line, index) => readLine(entry, line, index === 0));
	if (!entry.title && entry.url) entry.title = hostOf(entry.url);
	return entry;
}

const isComplete = (entry: FreeTextEntry): boolean => entry.title !== '' && entry.password !== '';

/**
 * Entries are separated by blank lines. A paragraph whose every line already holds a title and
 * a password ("Bank: jo / s3cret") is a list of one-line entries instead.
 */
function readParagraph(lines: readonly string[]): FreeTextEntry[] {
	const perLine = lines.map((line) => readBlock([line]));
	return lines.length > 1 && perLine.every(isComplete) ? perLine : [readBlock(lines)];
}

const isBlank = (entry: FreeTextEntry): boolean =>
	[entry.title, entry.url, entry.username, entry.password, entry.note].every((v) => v === '') &&
	entry.fields.length === 0;

export function parseFreeText(text: string): FreeTextResult {
	const entries = text
		.split(/\r?\n(?:[ \t]*\r?\n)+/)
		.map((paragraph) => paragraph.split(/\r?\n/).filter((line) => line.trim() !== ''))
		.filter((lines) => lines.length > 0)
		.flatMap(readParagraph)
		.filter((entry) => !isBlank(entry));

	return {
		entries: entries.slice(0, MAX_IMPORT_ROWS),
		overflow: Math.max(0, entries.length - MAX_IMPORT_ROWS)
	};
}

const tooLong = (name: string, value: string, max: number): string | undefined =>
	value.length > max ? `${name} is too long (${max} characters at most)` : undefined;

/** Same rules as the server, so that an entry shown as ready is one the server accepts. */
export function entryProblem(entry: FreeTextEntry): string | undefined {
	if (entry.title.trim() === '') return 'Missing title';
	if (entry.password === '') return 'Missing password';
	if (entry.fields.length > ENTRY_LIMITS.fields) {
		return `Too many fields (${ENTRY_LIMITS.fields} at most)`;
	}
	if (entry.fields.some((field) => field.label.trim() === '')) return 'A field has no name';

	return (
		tooLong('The title', entry.title.trim(), ENTRY_LIMITS.title) ??
		tooLong('The website', entry.url.trim(), ENTRY_LIMITS.url) ??
		tooLong('The username', entry.username.trim(), ENTRY_LIMITS.username) ??
		tooLong('The password', entry.password, ENTRY_LIMITS.password) ??
		tooLong('The note', entry.note, ENTRY_LIMITS.note) ??
		entry.fields
			.map(
				(field) =>
					tooLong('A field name', field.label.trim(), ENTRY_LIMITS.fieldLabel) ??
					tooLong('A field value', field.value, ENTRY_LIMITS.fieldValue)
			)
			.find(Boolean) ??
		normaliseUrl(entry.url).problem
	);
}
