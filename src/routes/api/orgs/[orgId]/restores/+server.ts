import { json } from '@sveltejs/kit';
import * as v from 'valibot';
import { describeIssue, restoreRequestSchema } from '#lib/backup.ts';
import { isSameOrigin, refuse, refuseFailure } from '#lib/server/api.ts';
import { isUuid } from '#lib/server/forms.ts';
import type { RequestHandler } from './$types';

/**
 * Puts back the entries of one part of a backup that no longer exist. The browser sends a backup
 * in several parts; each is complete by itself, and sending one again restores nothing twice.
 * The database refuses anyone but an owner and writes one audit row per entry put back.
 */
export const POST: RequestHandler = async ({ locals, params, request, url }) => {
	if (!isSameOrigin(request, url)) {
		return refuse(403, 'forbidden', 'Cross-site requests are not allowed.');
	}
	if (!isUuid(params.orgId)) return refuse(400, 'invalid_request', 'The request is not valid.');

	const body = v.safeParse(restoreRequestSchema, await request.json().catch(() => undefined));
	if (!body.success) {
		return refuse(422, 'invalid_backup', `This backup is damaged (${describeIssue(body.issues)}).`);
	}

	const { entries } = body.output;
	const { data: restored, error } = await locals.supabase.rpc('restore_entries', {
		p_org_id: params.orgId,
		p_entries: entries
	});
	if (error) return refuseFailure(error, 'restore failed', { orgId: params.orgId });

	return json({ restored, skipped: entries.length - restored });
};
