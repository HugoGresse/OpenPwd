<script lang="ts">
	import { onDestroy } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { copySecret, requestSecret } from '#lib/reveal.ts';

	interface Props {
		entryId: string;
	}

	let { entryId }: Props = $props();

	let code = $state<string>();
	let left = $state(0);
	let period = $state(30);
	let expiresAt = 0;
	let status = $state<{ kind: 'ok' | 'error'; text: string }>();
	let busy = $state(false);
	let ticker: ReturnType<typeof setInterval> | undefined;
	let statusTimer: ReturnType<typeof setTimeout> | undefined;

	const spaced = $derived(code ? code.replace(/^(\d{3,4})(\d{3,4})$/, '$1 $2') : undefined);

	function hide() {
		clearInterval(ticker);
		code = undefined;
	}

	/**
	 * Shown until it expires, then hidden: a new code is a new, audited request. The time left
	 * is read from the clock, not counted in ticks: timers stop while a phone is in another app.
	 */
	function show(value: string, validFor = 30, codePeriod = 30) {
		clearInterval(ticker);
		code = value;
		period = codePeriod;
		expiresAt = Date.now() + validFor * 1000;
		const tick = () => {
			left = Math.ceil((expiresAt - Date.now()) / 1000);
			if (left <= 0) hide();
		};
		tick();
		ticker = setInterval(tick, 500);
	}

	async function reveal() {
		if (code) return hide();
		busy = true;
		status = undefined;
		clearTimeout(statusTimer);
		const result = await requestSecret(entryId, 'totp', 'view');
		busy = false;
		if (!result.ok) {
			if (result.message) status = { kind: 'error', text: result.message };
			return;
		}
		void invalidateAll();
		show(result.value, result.validFor, result.period);
	}

	async function copy() {
		busy = true;
		status = undefined;
		clearTimeout(statusTimer);
		const result = await copySecret(entryId, 'totp');
		busy = false;
		if (!result.ok) {
			if (result.message) status = { kind: 'error', text: result.message };
			return;
		}
		void invalidateAll();
		const seconds = result.validFor ?? 30;
		status = {
			kind: 'ok',
			text: `Copied. This code works for ${seconds} more second${seconds > 1 ? 's' : ''}.`
		};
		clearTimeout(statusTimer);
		statusTimer = setTimeout(() => (status = undefined), 8000);
	}

	onDestroy(() => {
		clearInterval(ticker);
		clearTimeout(statusTimer);
	});
</script>

<div class="secret">
	<div class="label">2FA code</div>
	<div class="value">
		{#if spaced}
			<span class="code mono">{spaced}</span>
			<span class="timer" aria-label="{left} seconds left">
				<span
					class="bar"
					class:late={left <= 5}
					style:--left="{Math.min(100, (left / period) * 100)}%"
				></span>
				<span class="secs">{left}s</span>
			</span>
		{:else}
			<span class="mono hidden" aria-label="Hidden code">••• •••</span>
		{/if}
	</div>
	<div class="row">
		<button type="button" class="btn btn-small btn-secondary" disabled={busy} onclick={reveal}>
			{code ? 'Hide' : 'Show code'}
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
		border-top: var(--line-soft);
	}

	.label {
		color: var(--ink-soft);
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.value {
		display: flex;
		align-items: center;
		gap: 14px;
		min-height: 40px;
		padding: 6px 12px;
		border-radius: var(--radius-small);
		background: var(--paper);
	}

	.code {
		font-size: 22px;
		font-weight: 700;
		letter-spacing: 0.08em;
	}

	.hidden {
		color: var(--ink-faint);
	}

	.timer {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: 1;
		max-width: 160px;
	}

	.bar {
		position: relative;
		flex: 1;
		height: 6px;
		border-radius: 3px;
		background: var(--paper-deep);
		overflow: hidden;
	}

	.bar::after {
		position: absolute;
		inset: 0 auto 0 0;
		width: var(--left);
		border-radius: 3px;
		background: var(--sea);
		content: '';
		transition: width 1s linear;
	}

	.bar.late::after {
		background: var(--red);
	}

	.secs {
		color: var(--ink-soft);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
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
