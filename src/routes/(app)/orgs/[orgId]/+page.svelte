<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import { faviconHost } from '#lib/favicon.ts';
	import { formatDate } from '#lib/format.ts';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import SiteIcon from '#lib/components/SiteIcon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let search = $state('');
	const visibleEntries = $derived.by(() => {
		const needle = search.trim().toLowerCase();
		if (!needle) return data.entries;
		return data.entries.filter((entry) =>
			[entry.title, entry.url, entry.username].some((value) =>
				value?.toLowerCase().includes(needle)
			)
		);
	});

	let toast = $state<{ ok: boolean; message: string }>();
	let toastTimer: ReturnType<typeof setTimeout> | undefined;

	function announce(outcome: { ok: boolean; message: string }) {
		toast = outcome;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = undefined), outcome.ok ? 3500 : 6000);
	}

	function afterSecretCopy(outcome: { ok: boolean; message: string }) {
		announce(outcome);
		// "Last opened" changes with every copy of a password.
		if (outcome.ok) void invalidateAll();
	}

	const entryHref = (entryId: string) =>
		resolve('/(app)/orgs/[orgId]/entries/[entryId]', { orgId: data.organization.id, entryId });
</script>

<div class="toolbar">
	<label class="search">
		<span class="sr-only">Search passwords</span>
		<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
			<circle cx="10.5" cy="10.5" r="6.5" />
			<path d="m15.5 15.5 5 5" />
		</svg>
		<input type="search" placeholder="Search a site, a title, a username…" bind:value={search} />
		<span class="count">{visibleEntries.length}</span>
	</label>
	<div class="row">
		<a
			class="btn btn-secondary"
			href={resolve('/(app)/orgs/[orgId]/import', { orgId: data.organization.id })}
		>
			Import
		</a>
		<a
			class="btn btn-primary"
			href={resolve('/(app)/orgs/[orgId]/entries/new', { orgId: data.organization.id })}
		>
			<span aria-hidden="true">＋</span> New password
		</a>
	</div>
</div>

{#if data.entries.length === 0}
	<div class="empty">
		<h2>The vault is empty</h2>
		<p class="muted">Add the first password, or import a whole list from a spreadsheet.</p>
	</div>
{:else if visibleEntries.length === 0}
	<div class="empty">
		<h2>Nothing matches</h2>
		<p class="muted">No title, site or username contains “{search}”.</p>
	</div>
{:else}
	<ul class="entries">
		<li class="legend" aria-hidden="true">
			<span></span>
			<span>Site</span>
			<span>Username</span>
			<span>Password</span>
			<span>Last opened</span>
		</li>
		{#each visibleEntries as entry (entry.id)}
			{@const host = faviconHost(entry.url)}
			<li class="entry">
				<SiteIcon url={entry.url} title={entry.title} />
				<div class="what">
					<a class="title" href={entryHref(entry.id)}>{entry.title}</a>
					<span class="host">{host ?? 'No website'}</span>
				</div>
				<div class="cell user">
					{#if entry.username}
						<span class="mono value" title={entry.username}>{entry.username}</span>
						<CopyButton
							source={{ kind: 'plain', value: entry.username }}
							label="Copy username of {entry.title}"
							ondone={announce}
						/>
					{:else}
						<span class="muted">—</span>
					{/if}
				</div>
				<div class="cell pass">
					<span class="mono dots" aria-label="Hidden password">••••••••</span>
					<CopyButton
						source={{ kind: 'secret', entryId: entry.id, field: 'password' }}
						label="Copy password of {entry.title}"
						ondone={afterSecretCopy}
					/>
					{#if entry.has_totp}
						<CopyButton
							source={{ kind: 'secret', entryId: entry.id, field: 'totp' }}
							label="Copy the 2FA code of {entry.title}"
							text="2FA"
							copiedMessage="2FA code copied. It works for a few seconds only: paste it now."
							ondone={afterSecretCopy}
						/>
					{/if}
				</div>
				<span class="when">
					<span class="when-label">Last opened</span>
					{entry.last_accessed_at ? formatDate(entry.last_accessed_at) : 'Never'}
				</span>
			</li>
		{/each}
	</ul>
	<p class="muted footnote">
		Copying a password or a 2FA code is recorded in the audit log, like revealing it. Usernames are
		not secrets: copying one records nothing.
	</p>
{/if}

<div class="toast-zone" aria-live="polite">
	{#if toast}
		<p class="toast" class:bad={!toast.ok}>{toast.message}</p>
	{/if}
</div>

<style>
	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
	}

	.search {
		position: relative;
		display: block;
		flex: 1 1 320px;
		max-width: 520px;
	}

	.search svg {
		position: absolute;
		top: 50%;
		left: 18px;
		fill: none;
		stroke: var(--ink);
		stroke-width: 2.4;
		stroke-linecap: round;
		transform: translateY(-50%);
		pointer-events: none;
	}

	.search input {
		min-height: 54px;
		padding: 12px 64px 12px 50px;
		border-radius: 999px;
		font-size: 16px;
		box-shadow: var(--lift);
	}

	.count {
		position: absolute;
		top: 50%;
		right: 10px;
		min-width: 36px;
		padding: 4px 10px;
		border-radius: 999px;
		background: var(--ink);
		color: var(--paper);
		font-size: 12px;
		font-weight: 600;
		text-align: center;
		transform: translateY(-50%);
	}

	.entries {
		display: grid;
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.legend,
	.entry {
		display: grid;
		grid-template-columns: 46px minmax(0, 1.2fr) minmax(0, 1.3fr) minmax(0, 1.25fr) 130px;
		align-items: center;
		gap: 20px;
	}

	.legend {
		padding: 0 22px;
		color: var(--ink-soft);
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.entry {
		position: relative;
		padding: 14px 22px;
		border: var(--line);
		border-radius: var(--radius);
		background: var(--surface);
		box-shadow: var(--lift);
		transition:
			transform 180ms var(--ease),
			box-shadow 180ms var(--ease);
	}

	.entry:hover {
		box-shadow: var(--lift-hover);
		transform: translate(-2px, -2px);
	}

	.what {
		display: grid;
		gap: 2px;
		min-width: 0;
	}

	.title {
		overflow: hidden;
		color: var(--ink);
		font-size: 16px;
		font-weight: 700;
		text-decoration: none;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* The whole card opens the entry; the copy buttons sit above this layer. */
	.title::after {
		position: absolute;
		inset: 0;
		border-radius: var(--radius);
		content: '';
	}

	.title:hover {
		color: var(--red);
	}

	.title:focus-visible {
		outline: none;
	}

	.title:focus-visible::after {
		outline: 3px solid var(--sun-gold);
		outline-offset: 3px;
	}

	.host {
		overflow: hidden;
		color: var(--ink-faint);
		font-size: 13px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.cell {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}

	/* Password, copy and 2FA buttons: they wrap rather than run over the date column. */
	.cell.pass {
		flex-wrap: wrap;
		row-gap: 6px;
	}

	.value {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		overflow-wrap: normal;
	}

	.dots {
		color: var(--ink-faint);
		letter-spacing: 0.1em;
		white-space: nowrap;
	}

	.when {
		color: var(--ink-soft);
		font-size: 13px;
		text-align: right;
	}

	.when-label {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.footnote {
		font-size: 13px;
	}

	.toast-zone {
		position: fixed;
		z-index: 200;
		right: 0;
		bottom: 28px;
		left: 0;
		display: grid;
		place-items: center;
		pointer-events: none;
	}

	.toast {
		max-width: calc(100vw - 32px);
		padding: 12px 22px;
		border-radius: 999px;
		background: var(--ink);
		color: var(--paper);
		font-weight: 600;
		box-shadow: 3px 3px 0 var(--sun-gold);
		animation: rise 240ms var(--ease);
	}

	.toast.bad {
		background: var(--red);
		color: #fff;
		box-shadow: 3px 3px 0 var(--ink);
	}

	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(16px);
		}
	}

	@media (max-width: 899px) {
		.legend {
			display: none;
		}

		.entry {
			grid-template-columns: 46px minmax(0, 1fr);
			gap: 10px 16px;
		}

		.cell,
		.when {
			grid-column: 2;
		}

		.when {
			text-align: left;
		}

		.when-label {
			position: static;
			width: auto;
			height: auto;
			margin-right: 6px;
			clip-path: none;
			color: var(--ink-faint);
			font-size: 13px;
		}
	}

	@media (max-width: 639px) {
		.toolbar .row {
			width: 100%;
		}

		.toolbar .row .btn {
			flex: 1;
		}
	}
</style>
