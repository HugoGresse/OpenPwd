import { fail, type RequestEvent } from '@sveltejs/kit';
import * as v from 'valibot';
import { MAX_IMPORT_ROWS, normaliseUrl, parseImport } from '#lib/import.ts';
import { createEntry, entryInputSchema, type EntryInput } from '#lib/server/entries.ts';
import { entryServices } from '#lib/server/entry-services.ts';
import { toFailure } from '#lib/server/failures.ts';
import { firstIssue, formText } from '#lib/server/forms.ts';
import type { Actions } from './$types';

const MAX_ROWS_PAYLOAD = 2_000_000;

const reviewedRowsSchema = v.pipe(
	v.array(v.looseObject({ url: v.optional(v.string(), '') })),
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

async function importAll(event: RequestEvent<{ orgId: string }>, inputs: EntryInput[]) {
	const services = entryServices(event);
	let imported = 0;
	for (const input of inputs) {
		try {
			await createEntry(services, event.params.orgId, input);
			imported += 1;
		} catch (error) {
			const failure = toFailure(error);
			if (failure.status >= 500) console.error('import failed', { imported, error });
			return fail(failure.status, {
				imported,
				message:
					`${failure.message} ${imported} of ${inputs.length} passwords were imported. ` +
					`Remove the first ${imported} before trying again.`
			});
		}
	}

	return { imported };
}

export const actions: Actions = {
	table: async (event) => {
		const preview = parseImport(formText(await event.request.formData(), 'table'));
		if (preview.problem) return fail(400, { message: preview.problem });
		if (preview.rows.length === 0) return fail(400, { message: 'There is nothing to import.' });

		// Nothing is written unless every row is valid: a half-imported paste is hard to resume.
		const inputs: EntryInput[] = [];
		for (const row of preview.rows) {
			const input = row.problem ? undefined : v.safeParse(entryInputSchema, row);
			if (!input?.success) {
				const reason = row.problem ?? firstIssue(input?.issues ?? []);
				return fail(400, { message: `Line ${row.line}: ${reason}. Fix it and import again.` });
			}
			inputs.push(input.output);
		}

		return importAll(event, inputs);
	},

	/** Entries the member reviewed and corrected in the browser, sent as JSON. */
	reviewed: async (event) => {
		const payload = formText(await event.request.formData(), 'rows');
		if (payload.length > MAX_ROWS_PAYLOAD) {
			return fail(413, { message: 'This is too much for one import. Split it in two.' });
		}
		const rows = v.safeParse(reviewedRowsSchema, parseJson(payload));
		if (!rows.success) return fail(400, { message: firstIssue(rows.issues) });

		const inputs: EntryInput[] = [];
		for (const [index, row] of rows.output.entries()) {
			const address = normaliseUrl(row.url);
			const input = address.problem
				? undefined
				: v.safeParse(entryInputSchema, { ...row, url: address.url });
			if (!input?.success) {
				const reason = address.problem ?? firstIssue(input?.issues ?? []);
				return fail(400, { message: `Entry ${index + 1}: ${reason}. Fix it and import again.` });
			}
			inputs.push(input.output);
		}

		return importAll(event, inputs);
	}
};
