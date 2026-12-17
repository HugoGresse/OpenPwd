import { error } from '@sveltejs/kit';
import { trustedProjects } from '#lib/server/backup-keys.ts';
import { cipherSettings } from '#lib/server/settings.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params, parent }) => {
	const { role } = await parent();
	if (role !== 'owner') error(403, 'Only owners can back up an organization.');

	const [lastExport, entries, organization] = await Promise.all([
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
			.eq('org_id', params.orgId),
		locals.supabase.from('organizations').select('kms_key_name').eq('id', params.orgId).single()
	]);
	if (lastExport.error) throw lastExport.error;
	if (entries.error) throw entries.error;
	if (organization.error) throw organization.error;

	return {
		lastExport: lastExport.data,
		entryCount: entries.count ?? 0,
		keyName: organization.data.kms_key_name,
		trustedProjects: trustedProjects(cipherSettings, organization.data.kms_key_name)
	};
};
