import { error, fail } from '@sveltejs/kit';
import * as v from 'valibot';
import { failWith, firstIssue } from '#lib/server/forms.ts';
import { settings } from '#lib/server/settings.ts';
import type { AppSupabaseClient } from '#lib/server/supabase.ts';
import type { Actions, PageServerLoad } from './$types';

const DELIVERY_CHECKS = 4;
const DELIVERY_CHECK_MS = 1000;

/** What Slack answered to the organization's last message: queueing one proves nothing. */
async function slackDelivery(supabase: AppSupabaseClient, orgId: string) {
	const { data, error: failure } = await supabase
		.rpc('slack_delivery', { p_org_id: orgId })
		.maybeSingle();
	if (failure) throw failure;
	return data ?? undefined;
}

async function awaitDelivery(supabase: AppSupabaseClient, orgId: string) {
	for (let attempt = 0; attempt < DELIVERY_CHECKS; attempt += 1) {
		await new Promise((resolve) => setTimeout(resolve, DELIVERY_CHECK_MS));
		const delivery = await slackDelivery(supabase, orgId);
		if (delivery?.status !== 'pending') return delivery;
	}
	return undefined;
}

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
		slackNotify: data.slack_notify,
		slackDelivery:
			data.slack_notify === 'off' ? undefined : await slackDelivery(locals.supabase, params.orgId)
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

		const delivery = await awaitDelivery(locals.supabase, params.orgId);
		if (delivery?.status === 'delivered') {
			return { notice: 'Slack accepted the test message: it is in the channel.' };
		}
		if (delivery?.status === 'failed') {
			return fail(502, {
				message: `The test message did not go through. ${delivery.detail ?? 'Slack did not accept it'}. Check the address.`
			});
		}
		return {
			notice: 'The test message is on its way. Reload this page in a moment to see the result.'
		};
	}
};
