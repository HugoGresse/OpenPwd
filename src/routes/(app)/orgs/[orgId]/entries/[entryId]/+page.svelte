<script lang="ts">
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import SecretRow from '#lib/components/SecretRow.svelte';
	import SiteIcon from '#lib/components/SiteIcon.svelte';
	import TotpRow from '#lib/components/TotpRow.svelte';
	import { formatDate, safeExternalUrl } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const entry = $derived(data.entry);
	const link = $derived(safeExternalUrl(entry.url));
	/** A backup does not say who made the last edit. An edit made since the restore is later. */
	const restoredUnedited = $derived(
		entry.restored_at !== null && Date.parse(entry.updated_at) <= Date.parse(entry.restored_at)
	);
	let confirmingDelete = $state(false);
</script>

<div class="spread">
	<div class="named">
		<SiteIcon url={entry.url} title={entry.title} size="large" />
		<h2>{entry.title}</h2>
	</div>
	<div class="row">
		<a
			class="btn btn-small btn-secondary"
			href={resolve('/(app)/orgs/[orgId]/entries/[entryId]/edit', {
				orgId: data.organization.id,
				entryId: entry.id
			})}
		>
			Edit
		</a>
		<button
			type="button"
			class="btn btn-small btn-danger"
			onclick={() => (confirmingDelete = true)}
		>
			Delete
		</button>
	</div>
</div>

{#if form?.message}
	<p class="alert" role="alert">{form.message}</p>
{/if}

{#if confirmingDelete}
	<form method="POST" action="?/delete" class="alert spread" use:enhance>
		<span>Delete “{entry.title}” for everyone? This cannot be undone.</span>
		<span class="row">
			<button class="btn btn-small btn-danger">Delete permanently</button>
			<button type="button" class="btn btn-small" onclick={() => (confirmingDelete = false)}>
				Keep
			</button>
		</span>
	</form>
{/if}

<section class="card">
	<dl class="plain">
		<dt class="muted">Website</dt>
		<dd>
			{#if link}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- external site -->
				<a href={link} target="_blank" rel="noopener noreferrer">{entry.url}</a>
			{:else}
				{entry.url ?? '—'}
			{/if}
		</dd>
		<dt class="muted">Username</dt>
		<dd class="user">
			<span class="mono">{entry.username ?? '—'}</span>
			{#if entry.username}
				<CopyButton
					source={{ kind: 'plain', value: entry.username }}
					label="Copy username of {entry.title}"
				/>
			{/if}
		</dd>
	</dl>

	<SecretRow entryId={entry.id} field="password" label="Password" />
	{#if entry.has_totp}
		<TotpRow entryId={entry.id} />
	{/if}
	{#each entry.field_labels as label, index (index)}
		<SecretRow entryId={entry.id} field="field:{index}" {label} multiline />
	{/each}
	{#if entry.has_note}
		<SecretRow entryId={entry.id} field="note" label="Note" multiline />
	{/if}
</section>

<section class="card">
	<dl class="plain">
		<dt class="muted">Last edited</dt>
		<dd>
			{formatDate(entry.updated_at)}
			{#if restoredUnedited}
				(restored from a backup on {formatDate(entry.restored_at)})
			{:else}
				by {entry.editor?.email ?? 'a removed account'}
			{/if}
		</dd>
		<dt class="muted">Last opened</dt>
		<dd>
			{#if entry.last_accessed_at}
				{formatDate(entry.last_accessed_at)} by {entry.reader?.email ?? 'a removed account'}
			{:else if entry.restored_at}
				Not since it was restored from a backup on {formatDate(entry.restored_at)}
			{:else}
				Never
			{/if}
		</dd>
		<dt class="muted">Created</dt>
		<dd>{formatDate(entry.created_at)}</dd>
	</dl>
</section>

<style>
	.named {
		display: flex;
		align-items: center;
		gap: 18px;
		min-width: 0;
	}

	.named h2 {
		font-size: clamp(32px, 5vw, 48px);
		overflow-wrap: anywhere;
	}

	.user {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12px;
	}

	.plain dt {
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.plain {
		display: grid;
		grid-template-columns: 160px minmax(0, 1fr);
		gap: 12px 16px;
		margin: 0;
	}

	.plain dd {
		margin: 0;
		overflow-wrap: anywhere;
	}

	section .plain:first-child:not(:last-child) {
		padding-bottom: 14px;
		border-bottom: var(--line-soft);
	}

	@media (max-width: 639px) {
		.plain {
			grid-template-columns: minmax(0, 1fr);
			gap: 4px;
		}
	}
</style>
