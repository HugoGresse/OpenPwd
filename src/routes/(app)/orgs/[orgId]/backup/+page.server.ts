import { error, fail } from '@sveltejs/kit';
import { MAX_BACKUP_BYTES, parseBackup } from '#lib/backup.ts';
import { failWith } from '#lib/server/forms.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params, parent }) => {
	const { role } = await parent();
	if (role !== 'owner') error(403, 'Only owners can back up an organization.');

	const [lastExport, entries] = await Promise.all([
		locals.supabase
			.from('audit_log')
			.select('created_at, actor_email')
			.eq('org_id', params.orgId)
			.eq('action', 'org.export')
			.order('id', { ascending: false })
			.limit(1)
			.maybeSingle(),
		locals.supabase
			.from('entries')
			.select('id', { count: 'exact', head: true })
			.eq('org_id', params.orgId)
	]);
	if (lastExport.error) throw lastExport.error;
	if (entries.error) throw entries.error;

	return { lastExport: lastExport.data, entryCount: entries.count ?? 0 };
};

export const actions: Actions = {
	restore: async ({ locals, params, request }) => {
		const file = (await request.formData()).get('backup');
		if (!(file instanceof File) || file.size === 0) {
			return fail(400, { message: 'Choose a backup file first.' });
		}
		if (file.size > MAX_BACKUP_BYTES) {
			return fail(413, { message: 'This file is too large to be restored here.' });
		}

		const parsed = parseBackup(await file.text());
		if (parsed.problem !== undefined) return fail(422, { message: parsed.problem });

		const { data: restored, error: restoreError } = await locals.supabase.rpc('restore_entries', {
			p_org_id: params.orgId,
			p_entries: parsed.backup.entries
		});
		if (restoreError) return failWith(restoreError, 'restore failed');

		return { restored, alreadyThere: parsed.backup.entries.length - restored };
	}
};
