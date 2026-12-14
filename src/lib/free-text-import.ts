import { coreColumnOf, MAX_IMPORT_ROWS, normaliseUrl, type CoreColumn } from './import';

export interface FreeTextEntry {
	title: string;
	url: string;
	username: string;
	password: string;
	note: string;
	fields: { label: string; value: string }[];
}

export interface FreeTextResult {
	entries: FreeTextEntry[];
	/** Entries found beyond the limit of one import, left out of `entries`. */
	overflow: number;
}

const LABELLED = /^([^:=\t]{1,40}?)\s*[:=](\s*)(.*)$/;
const FIELD_NAME = /^\p{L}[\p{L}\p{N} '’._/-]*$/u;
const BULLET = /^\s*(?:[-–—•*]|\d{1,3}[.)])\s+/;
const EMAIL = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;
const WEB_ADDRESS = /^(?:https?:\/\/\S+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]\S*)?)$/i;
const USER_AND_PASSWORD = /^(\S+)\s+[/|]\s+(\S.*)$/;

const emptyEntry = (): FreeTextEntry => ({
	title: '',
	url: '',
	username: '',
	password: '',
	note: '',
	fields: []
});

const addNote = (entry: FreeTextEntry, line: string) => {
	entry.note = entry.note ? `${entry.note}\n${line}` : line;
};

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
	else if (!/\s/.test(text) && !entry.password) entry.password = text;
	else addNote(entry, text);
}

function setColumn(entry: FreeTextEntry, column: CoreColumn, label: string, value: string): void {
	if (value === '') return;
	if (column === 'note') addNote(entry, value);
	else if (entry[column] === '') entry[column] = value;
	else entry.fields.push({ label, value });
}

function readLine(entry: FreeTextEntry, rawLine: string, isFirst: boolean): void {
	const line = rawLine.replace(BULLET, '').trim();
	const labelled = LABELLED.exec(line);
	const label = labelled?.[1]?.trim() ?? '';
	const value = labelled?.[3]?.trim() ?? '';
	const column = coreColumnOf(label);
	// "https://x" and a password such as "Sup3r:Pass" hold a colon without naming a field: an
	// unknown name only counts when it reads like one and a space or the line end follows.
	const namesField =
		column !== undefined ||
		(FIELD_NAME.test(label) && (labelled?.[2] !== '' || value === '') && !value.startsWith('//'));
	if (!labelled || !namesField) {
		absorb(entry, line);
		return;
	}

	if (column) setColumn(entry, column, label, value);
	else if (isFirst && !entry.title) {
		entry.title = label;
		absorb(entry, value);
	} else if (value === '') absorb(entry, label);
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

export function entryProblem(entry: FreeTextEntry): string | undefined {
	if (entry.title.trim() === '') return 'Missing title';
	if (entry.password === '') return 'Missing password';
	if (entry.fields.some((field) => field.label.trim() === '')) return 'A field has no name';
	return normaliseUrl(entry.url).problem;
}
