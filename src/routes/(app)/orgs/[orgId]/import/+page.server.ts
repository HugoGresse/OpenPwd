import { fail, type RequestEvent } from '@sveltejs/kit';
import * as v from 'valibot';
import { MAX_IMPORT_ROWS, normaliseUrl, parseImport } from '#lib/import.ts';
import {
	createEntry,
	entryExists,
	entryInputSchema,
	type EntryInput
} from '#lib/server/entries.ts';
import { entryServices } from '#lib/server/entry-services.ts';
import { toFailure } from '#lib/server/failures.ts';
import { firstIssue, formText } from '#lib/server/forms.ts';
import type { Actions } from './$types';

const MAX_ROWS_PAYLOAD = 2_000_000;

const idSchema = v.pipe(v.string(), v.uuid());

const reviewedRowsSchema = v.pipe(
	v.array(v.looseObject({ id: idSchema, url: v.optional(v.string(), '') })),
	v.minLength(1, 'There is nothing to import.'),
	v.maxLength(MAX_IMPORT_ROWS, `Import at most ${MAX_IMPORT_ROWS} entries at a time.`)
);

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

interface ImportItem {
	id: string;
	input: EntryInput;
}

/** The database refuses an id it has seen: for an import sent twice, that entry is done. */
const isRepeat = (error: unknown): boolean =>
	typeof error === 'object' &&
	error !== null &&
	'code' in error &&
	(error.code === '42501' || error.code === '23505');

async function importAll(
	event: RequestEvent<{ orgId: string }>,
	items: ImportItem[],
	afterPartial: (imported: number) => string
) {
	const services = entryServices(event);
	const { orgId } = event.params;
	let imported = 0;
	for (const { id, input } of items) {
		try {
			await createEntry(services, orgId, input, id);
		} catch (error) {
			if (isRepeat(error) && (await entryExists(services.supabase, orgId, id))) {
				imported += 1;
				continue;
			}
			const failure = toFailure(error);
			if (failure.status >= 500) console.error('import failed', { imported, error });
			return fail(failure.status, {
				imported,
				message:
					`${failure.message} ${imported} of ${items.length} passwords were imported. ` +
					afterPartial(imported)
			});
		}
		imported += 1;
	}

	return { imported };
}

export const actions: Actions = {
	table: async (event) => {
		const form = await event.request.formData();
		const preview = parseImport(formText(form, 'table'));
		const ids = v.safeParse(v.array(idSchema), parseJson(formText(form, 'ids')));
		if (preview.problem) return fail(400, { message: preview.problem });
		if (preview.rows.length === 0) return fail(400, { message: 'There is nothing to import.' });

		// Nothing is written unless every row is valid: a half-imported paste is hard to resume.
		const items: ImportItem[] = [];
		for (const [index, row] of preview.rows.entries()) {
			const input = row.problem ? undefined : v.safeParse(entryInputSchema, row);
			if (!input?.success) {
				const reason = row.problem ?? firstIssue(input?.issues ?? []);
				return fail(400, { message: `Line ${row.line}: ${reason}. Fix it and import again.` });
			}
			const id = (ids.success ? ids.output[index] : undefined) ?? crypto.randomUUID();
			items.push({ id, input: input.output });
		}

		return importAll(
			event,
			items,
			(imported) => `Remove the first ${imported} rows before trying again.`
		);
	},

	/** Entries the member reviewed and corrected in the browser, sent as JSON. */
	reviewed: async (event) => {
		const payload = formText(await event.request.formData(), 'rows');
		if (payload.length > MAX_ROWS_PAYLOAD) {
			return fail(413, { message: 'This is too much for one import. Split it in two.' });
		}
		const rows = v.safeParse(reviewedRowsSchema, parseJson(payload));
		if (!rows.success) return fail(400, { message: firstIssue(rows.issues) });

		const items: ImportItem[] = [];
		for (const [index, row] of rows.output.entries()) {
			const address = normaliseUrl(row.url);
			const input = address.problem
				? undefined
				: v.safeParse(entryInputSchema, { ...row, url: address.url });
			if (!input?.success) {
				const reason = address.problem ?? firstIssue(input?.issues ?? []);
				return fail(400, { message: `Entry ${index + 1}: ${reason}. Fix it and import again.` });
			}
			items.push({ id: row.id, input: input.output });
		}

		return importAll(
			event,
			items,
			() => 'They were removed from the list below: fix the problem and import the rest.'
		);
	}
};
