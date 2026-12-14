import { fail, redirect } from '@sveltejs/kit';
import { failWith, formText } from '#lib/server/forms.ts';
import { settings } from '#lib/server/settings.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const { data, error } = await locals.supabase
		.from('organization_members')
		.select(
			'role, organizations(id, name, auto_join, creator:profiles!organizations_created_by_fkey(email))'
		)
		.eq('user_id', locals.user?.id ?? '')
		.order('created_at');
	if (error) throw error;

	return {
		allowedDomain: settings.allowedGoogleDomain,
		organizations: data.map((membership) => ({
			...membership.organizations,
			role: membership.role
		}))
	};
};

export const actions: Actions = {
	create: async ({ locals, request }) => {
		const form = await request.formData();
		const name = formText(form, 'name').trim();
		if (name.length < 1 || name.length > 80) {
			return fail(400, { message: 'Give the organization a name of 1 to 80 characters.' });
		}

		const { data: orgId, error } = await locals.supabase.rpc('create_organization', {
			p_name: name,
			p_auto_join: form.get('autoJoin') === 'on'
		});
		if (error) return failWith(error, 'create_organization failed');

		redirect(303, `/orgs/${orgId}`);
	}
};
