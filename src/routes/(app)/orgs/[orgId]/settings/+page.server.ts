import { error, fail } from '@sveltejs/kit';
import * as v from 'valibot';
import { failWith, firstIssue } from '#lib/server/forms.ts';
import { settings } from '#lib/server/settings.ts';
import type { Actions, PageServerLoad } from './$types';

const slackSchema = v.object({
	notify: v.picklist(['off', 'copy', 'reveal'], 'Pick when to notify.'),
	url: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(300, 'This address is too long.')), '')
});

export const load: PageServerLoad = async ({ locals, params, parent }) => {
	const { role } = await parent();
	if (role !== 'owner') error(404, 'Not found');

	const { data, error: failure } = await locals.supabase
		.from('organizations')
		.select('auto_join, slack_notify')
		.eq('id', params.orgId)
		.single();
	if (failure) throw failure;

	return {
		allowedDomain: settings.allowedGoogleDomain,
		autoJoin: data.auto_join,
		slackNotify: data.slack_notify
	};
};

export const actions: Actions = {
	autoJoin: async ({ locals, params, request }) => {
		const enabled = (await request.formData()).get('autoJoin') === 'on';
		const { error: failure } = await locals.supabase.rpc('set_organization_auto_join', {
			p_org_id: params.orgId,
			p_enabled: enabled
		});
		if (failure) return failWith(failure, 'set_organization_auto_join failed');

		return {
			notice: enabled
				? 'Everyone who signs in is now a member of this organization.'
				: 'New accounts no longer join automatically. Current members stay.'
		};
	},

	slack: async ({ locals, params, request }) => {
		const input = v.safeParse(slackSchema, Object.fromEntries(await request.formData()));
		if (!input.success) return fail(400, { message: firstIssue(input.issues) });

		const { error: failure } = await locals.supabase.rpc('set_slack_notifications', {
			p_org_id: params.orgId,
			p_notify: input.output.notify,
			p_url: input.output.url || undefined
		});
		if (failure) return failWith(failure, 'set_slack_notifications failed');

		return {
			notice:
				input.output.notify === 'off'
					? 'Slack notifications are off and the address was forgotten.'
					: 'Slack notifications saved. Send a test message to check the channel.'
		};
	},

	slackTest: async ({ locals, params }) => {
		const { error: failure } = await locals.supabase.rpc('test_slack_notifications', {
			p_org_id: params.orgId
		});
		if (failure) return failWith(failure, 'test_slack_notifications failed');

		return { notice: 'Test message sent. It should appear in the channel within a few seconds.' };
	}
};
