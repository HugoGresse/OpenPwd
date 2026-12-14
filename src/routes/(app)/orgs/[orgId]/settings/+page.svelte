<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const message = $derived(form && 'message' in form ? form.message : undefined);
	const notice = $derived(form && 'notice' in form ? form.notice : undefined);
	const slackOn = $derived(data.slackNotify !== 'off');
</script>

{#if message}
	<p class="alert" role="alert">{message}</p>
{/if}
{#if notice}
	<p class="notice" role="status">{notice}</p>
{/if}

<section class="card stack">
	<h2>Who joins</h2>
	<form method="POST" action="?/autoJoin" class="stack" use:enhance>
		<label class="check">
			<input type="checkbox" name="autoJoin" checked={data.autoJoin} />
			<span>
				Everyone at {data.allowedDomain} joins automatically
				<span class="muted hint">
					Accounts that already signed in are added when you save, the others at their first
					sign-in, all as members. Switching this off later keeps the members it brought in. Opening
					a password still requires being in the Google group that holds the encryption key.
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
		A message goes to a Slack channel each time a secret of this organization leaves the vault. It
		names the member, the entry and the field. It never contains the secret.
	</p>
	<form method="POST" action="?/slack" class="stack" autocomplete="off" use:enhance>
		<label>
			Notify
			<select name="notify">
				<option value="off" selected={data.slackNotify === 'off'}>Never</option>
				<option value="copy" selected={data.slackNotify === 'copy'}>
					When a secret is copied
				</option>
				<option value="reveal" selected={data.slackNotify === 'reveal'}>
					When a secret is copied, revealed or opened for editing
				</option>
			</select>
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
