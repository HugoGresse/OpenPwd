import { json } from '@sveltejs/kit';
import { backupFileName } from '#lib/backup.ts';
import { toFailure } from '#lib/server/failures.ts';
import { isUuid } from '#lib/server/forms.ts';
import type { RequestHandler } from './$types';

const refuse = (status: number, code: string, message: string) =>
	json({ code, message }, { status });

const organizationNameOf = (backup: unknown): string => {
	const organization = (backup as { organization?: { name?: unknown } } | null)?.organization;
	return typeof organization?.name === 'string' ? organization.name : '';
};

/**
 * Records one export of an organization and returns it as a file: every entry, still encrypted.
 * The database refuses anyone but an owner and writes the audit row.
 */
export const POST: RequestHandler = async ({ locals, params, request, url }) => {
	if (request.headers.get('origin') !== url.origin) {
		return refuse(403, 'forbidden', 'Cross-site requests are not allowed.');
	}
	if (!isUuid(params.orgId)) return refuse(400, 'invalid_request', 'The request is not valid.');

	const { data, error } = await locals.supabase.rpc('export_organization', {
		p_org_id: params.orgId
	});
	if (error) {
		const failure = toFailure(error);
		if (failure.status >= 500) console.error('export failed', { orgId: params.orgId, error });
		return refuse(failure.status, failure.code, failure.message);
	}

	const fileName = backupFileName(organizationNameOf(data), new Date());
	return new Response(JSON.stringify(data, null, '\t'), {
		headers: {
			'content-type': 'application/json',
			'content-disposition': `attachment; filename="${fileName}"`
		}
	});
};
