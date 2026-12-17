import { backupFileName } from '#lib/backup.ts';
import { isSameOrigin, refuse, refuseFailure } from '#lib/server/api.ts';
import { nameEveryKey } from '#lib/server/backup-keys.ts';
import { isUuid } from '#lib/server/forms.ts';
import { cipherSettings } from '#lib/server/settings.ts';
import type { RequestHandler } from './$types';

const organizationNameOf = (backup: unknown): string => {
	const organization = (backup as { organization?: { name?: unknown } } | null)?.organization;
	return typeof organization?.name === 'string' ? organization.name : '';
};

/**
 * Records one export of an organization and returns it as a file: every entry, still encrypted.
 * The database refuses anyone but an owner and writes the audit row.
 */
export const POST: RequestHandler = async ({ locals, params, request, url }) => {
	if (!isSameOrigin(request, url)) {
		return refuse(403, 'forbidden', 'Cross-site requests are not allowed.');
	}
	if (!isUuid(params.orgId)) return refuse(400, 'invalid_request', 'The request is not valid.');

	const { data, error } = await locals.supabase.rpc('export_organization', {
		p_org_id: params.orgId
	});
	if (error) return refuseFailure(error, 'export failed', { orgId: params.orgId });

	const fileName = backupFileName(organizationNameOf(data), new Date());
	const content = nameEveryKey(data, cipherSettings);
	// A stream, not a string: Vercel limits a response sent in one piece to 4.5 MB.
	return new Response(new Blob([JSON.stringify(content)]).stream(), {
		headers: {
			'content-type': 'application/json',
			'content-disposition': `attachment; filename="${fileName}"`
		}
	});
};
