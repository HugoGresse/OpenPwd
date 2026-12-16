<script lang="ts">
	import { onDestroy } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { CLIPBOARD_EXPOSURE_MS } from '#lib/clipboard.ts';
	import { copySecret, requestSecret } from '#lib/reveal.ts';

	interface Props {
		entryId: string;
		field: string;
		label: string;
		multiline?: boolean;
	}

	const EXPOSURE_MS = CLIPBOARD_EXPOSURE_MS;

	let { entryId, field, label, multiline = false }: Props = $props();

	let revealed = $state<string>();
	let status = $state<{ kind: 'ok' | 'error'; text: string }>();
	let busy = $state(false);
	let hideTimer: ReturnType<typeof setTimeout> | undefined;
	let statusTimer: ReturnType<typeof setTimeout> | undefined;

	function hide() {
		clearTimeout(hideTimer);
		revealed = undefined;
	}

	async function toggleReveal() {
		if (revealed !== undefined) return hide();
		busy = true;
		status = undefined;
		clearTimeout(statusTimer);
		const result = await requestSecret(entryId, field, 'view');
		busy = false;
		if (!result.ok) {
			if (result.message) status = { kind: 'error', text: result.message };
			return;
		}
		void invalidateAll();
		revealed = result.value;
		hideTimer = setTimeout(hide, EXPOSURE_MS);
	}

	async function copy() {
		busy = true;
		status = undefined;
		clearTimeout(statusTimer);
		const result = await copySecret(entryId, field);
		busy = false;
		if (!result.ok) {
			if (result.message) status = { kind: 'error', text: result.message };
			return;
		}
		void invalidateAll();
		status = {
			kind: 'ok',
			text: 'Copied. The clipboard is emptied after 30 seconds, once this tab is in front.'
		};
		clearTimeout(statusTimer);
		statusTimer = setTimeout(() => (status = undefined), EXPOSURE_MS);
	}

	onDestroy(() => {
		clearTimeout(hideTimer);
		clearTimeout(statusTimer);
	});
</script>

<div class="secret">
	<div class="label muted">{label}</div>
	<div class="value mono" class:multiline>
		{#if revealed === undefined}
			<span aria-label="Hidden value">••••••••••••</span>
		{:else}
			{revealed}
		{/if}
	</div>
	<div class="row">
		<button
			type="button"
			class="btn btn-small btn-secondary"
			disabled={busy}
			onclick={toggleReveal}
		>
			{revealed === undefined ? 'Reveal' : 'Hide'}
		</button>
		<button type="button" class="btn btn-small btn-primary" disabled={busy} onclick={copy}>
			Copy
		</button>
	</div>
	{#if status}
		<p class="status" class:error={status.kind === 'error'} role="status">{status.text}</p>
	{/if}
</div>

<style>
	.secret {
		display: grid;
		grid-template-columns: 160px minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px 16px;
		padding: 14px 0;
		border-bottom: var(--line-soft);
	}

	.secret:last-child {
		border-bottom: none;
	}

	.label {
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.value {
		padding: 8px 12px;
		border-radius: var(--radius-small);
		background: var(--paper);
	}

	.value.multiline {
		white-space: pre-wrap;
	}

	.status {
		grid-column: 2 / -1;
		color: var(--sea);
		font-weight: 600;
	}

	.status.error {
		color: var(--red);
	}

	@media (max-width: 639px) {
		.secret {
			grid-template-columns: minmax(0, 1fr);
		}

		.status {
			grid-column: 1;
		}
	}
</style>
