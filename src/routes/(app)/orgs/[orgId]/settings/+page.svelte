<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatDate } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const message = $derived(form && 'message' in form ? form.message : undefined);
	const notice = $derived(form && 'notice' in form ? form.notice : undefined);
	const slackOn = $derived(data.slackNotify !== 'off');
	const delivery = $derived(data.slackDelivery);
</script>

{#if message}
	<p class="alert" role="alert">{message}</p>
{/if}
{#if notice}
	<p class="notice" role="status">{notice}</p>
{/if}

<section class="card stack">
	<h2>Who joins</h2>
	<!-- No reset after saving: the box would fall back to what it showed when the page loaded. -->
	<form
		method="POST"
		action="?/autoJoin"
		class="stack"
		use:enhance={() =>
			({ update }) =>
				update({ reset: false })}
	>
		<label class="check">
			<input type="checkbox" name="autoJoin" checked={data.autoJoin} />
			<span>
				Everyone at {data.allowedDomain} joins automatically
				<span class="muted hint">
					Accounts that already signed in are added when you save, the others at their first
					sign-in, all as members. People removed from this organization, or who left it, are not
					added back: add them on the Members page. Switching this off later keeps the members it
					brought in. Opening a password still requires being in the Google group that holds the
					encryption key.
				</span>
			</span>
		</label>
		<div><button class="btn btn-primary">Save</button></div>
	</form>
</section>

<section class="card stack">
	<div class="spread">
		<h2>Slack notifications</h2>
		<span class="badge" class:badge-neutral={!slackOn}>{slackOn ? 'on' : 'off'}</span>
	</div>
	<p class="muted">
		A message goes to a Slack channel when a secret of this organization leaves the vault. It names
		the member, the entry and the field, or the number of passwords in a backup. It never contains
		the secret.
	</p>
	{#if delivery && delivery.status !== 'none'}
		<p class={delivery.status === 'failed' ? 'alert' : 'muted'} role="status">
			{#if delivery.status === 'delivered'}
				Last message accepted by Slack, {formatDate(delivery.requested_at)}.
			{:else if delivery.status === 'failed'}
				Last message refused, {formatDate(delivery.requested_at)}. {delivery.detail} Nothing reaches the
				channel until the address is corrected.
			{:else if delivery.status === 'pending'}
				Last message on its way.
			{:else}
				Last message sent {formatDate(delivery.requested_at)}; its result is no longer kept.
			{/if}
		</p>
	{/if}
	<form method="POST" action="?/slack" class="stack" autocomplete="off" use:enhance>
		<label>
			Notify
			<select name="notify">
				<option value="off" selected={data.slackNotify === 'off'}>Never</option>
				<option value="reveal" selected={data.slackNotify === 'reveal'}>
					Every time a secret is opened: copied, revealed or edited
				</option>
				<option value="copy" selected={data.slackNotify === 'copy'}>
					Only when the Copy button is used
				</option>
			</select>
			<span class="muted">
				Only the first choice covers every way of reading a secret. With the second, a member who
				reveals a password on screen and copies it by hand sends no message. A backup downloaded by
				an owner is announced with both.
			</span>
		</label>
		<label>
			Incoming webhook address
			<input
				name="url"
				type="password"
				maxlength="300"
				autocomplete="off"
				placeholder={slackOn
					? 'Leave empty to keep the current address'
					: 'https://hooks.slack.com/services/…'}
			/>
			<span class="muted">
				Create one in Slack: Apps, Incoming Webhooks, Add to a channel. Anyone holding this address
				can post to that channel, so it is stored where it cannot be read back, not even here.
			</span>
		</label>
		<div><button class="btn btn-primary">Save</button></div>
	</form>
	{#if slackOn}
		<form method="POST" action="?/slackTest" use:enhance>
			<button class="btn btn-secondary">Send a test message</button>
		</form>
	{/if}
</section>

<style>
	.hint {
		display: block;
	}
</style>
