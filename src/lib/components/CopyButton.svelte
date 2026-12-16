<script lang="ts">
	import { onDestroy } from 'svelte';
	import { copyPlain, copySecret } from '#lib/reveal.ts';

	type Source =
		{ kind: 'secret'; entryId: string; field: string } | { kind: 'plain'; value: string };

	interface Props {
		source: Source;
		/** Says what is copied, for screen readers and the tooltip: "Copy password of Mailchimp". */
		label: string;
		text?: string;
		/** Called after every attempt, with what to tell the member. */
		ondone?: (outcome: { ok: boolean; message: string }) => void;
	}

	let { source, label, text = 'Copy', ondone }: Props = $props();

	let phase = $state<'idle' | 'busy' | 'done' | 'failed'>('idle');
	let resetTimer: ReturnType<typeof setTimeout> | undefined;

	function settle(next: 'done' | 'failed') {
		phase = next;
		clearTimeout(resetTimer);
		resetTimer = setTimeout(() => (phase = 'idle'), 2200);
	}

	async function copy() {
		if (phase === 'busy') return;
		phase = 'busy';
		if (source.kind === 'plain') {
			const ok = await copyPlain(source.value);
			settle(ok ? 'done' : 'failed');
			ondone?.({ ok, message: ok ? 'Username copied.' : 'The browser refused clipboard access.' });
			return;
		}
		const result = await copySecret(source.entryId, source.field);
		if (result.ok) {
			settle('done');
			ondone?.({ ok: true, message: 'Password copied. The clipboard is emptied in 30 seconds.' });
		} else if (result.message) {
			settle('failed');
			ondone?.({ ok: false, message: result.message });
		} else {
			phase = 'idle';
		}
	}

	onDestroy(() => clearTimeout(resetTimer));
</script>

<button
	type="button"
	class="copy {phase}"
	class:secret={source.kind === 'secret'}
	aria-label={label}
	title={label}
	disabled={phase === 'busy'}
	onclick={copy}
>
	<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
		{#if phase === 'done'}
			<path d="M4 12.5 9.5 18 20 6.5" />
		{:else if phase === 'failed'}
			<path d="M6 6l12 12M18 6 6 18" />
		{:else}
			<rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
			<path d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
		{/if}
	</svg>
	<span>{phase === 'done' ? 'Copied' : phase === 'failed' ? 'Failed' : text}</span>
</button>

<style>
	.copy {
		position: relative;
		z-index: 1;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		padding: 5px 12px 5px 10px;
		border: var(--line);
		border-radius: 999px;
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		font-size: 11px;
		font-weight: 800;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		white-space: nowrap;
		cursor: pointer;
		box-shadow: 2px 2px 0 var(--ink);
		transition:
			transform 120ms var(--ease),
			box-shadow 120ms var(--ease),
			background-color 120ms;
	}

	.copy:hover {
		transform: translate(-1px, -1px);
		box-shadow: 3px 3px 0 var(--ink);
	}

	.copy:active {
		transform: translate(2px, 2px);
		box-shadow: 0 0 0 var(--ink);
	}

	.copy.secret {
		background: var(--sun-gold);
	}

	.copy.busy {
		cursor: progress;
		opacity: 0.6;
	}

	.copy.done {
		background: var(--sea);
		color: #fff;
		animation: bump 260ms var(--ease);
	}

	.copy.failed {
		background: var(--red);
		color: #fff;
	}

	.copy:focus-visible {
		outline: 3px solid var(--red);
		outline-offset: 2px;
	}

	svg {
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	@keyframes bump {
		50% {
			transform: scale(1.08);
		}
	}
</style>
