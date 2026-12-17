<script lang="ts">
	import { resolve } from '$app/paths';
	import { applyAction, enhance } from '$app/forms';
	import type { Snippet } from 'svelte';

	interface Props {
		allowedDomain: string;
		/** The button that opens the dialog, given `open` to call. */
		trigger: Snippet<[() => void]>;
	}

	let { allowedDomain, trigger }: Props = $props();

	let dialog = $state<HTMLDialogElement>();
	let nameInput = $state<HTMLInputElement>();
	let message = $state<string>();
	let busy = $state(false);

	function open() {
		message = undefined;
		dialog?.showModal();
		nameInput?.focus();
	}

	const close = () => dialog?.close();

	/** A click on the backdrop lands on the dialog itself, outside its panel. */
	function closeOnBackdrop(event: MouseEvent) {
		if (event.target === dialog) close();
	}
</script>

{@render trigger(open)}

<dialog bind:this={dialog} aria-labelledby="new-org-title" onclick={closeOnBackdrop}>
	<form
		method="POST"
		action="{resolve('/(app)')}?/create"
		class="panel"
		use:enhance={({ formElement }) => {
			busy = true;
			message = undefined;
			return async ({ result }) => {
				busy = false;
				if (result.type === 'failure') {
					const data = result.data as { message?: string } | undefined;
					message = data?.message ?? 'The organization could not be created.';
					return;
				}
				if (result.type === 'redirect') {
					formElement.reset();
					close();
				}
				await applyAction(result);
			};
		}}
	>
		<header class="head">
			<span class="eyebrow">New organization</span>
			<h2 id="new-org-title">Open a new vault</h2>
			<button type="button" class="close" aria-label="Close" onclick={close}>✕</button>
		</header>

		<div class="body stack">
			<p class="muted">
				An organization is a shared vault: a team, a committee, an edition. You become its owner and
				add the people who should see its passwords.
			</p>
			{#if message}
				<p class="alert" role="alert">{message}</p>
			{/if}
			<label>
				Name
				<input
					bind:this={nameInput}
					name="name"
					required
					maxlength="80"
					autocomplete="off"
					placeholder="Treasury, Sponsors, Edition 2027…"
				/>
			</label>
			<label class="check">
				<input type="checkbox" name="autoJoin" />
				<span>
					Everyone at {allowedDomain} joins automatically
					<span class="muted hint">
						Accounts that already signed in are added now, the others at their first sign-in, all as
						members. Leave it off for passwords only a few people should see.
					</span>
				</span>
			</label>
		</div>

		<footer class="foot">
			<button type="button" class="btn btn-ghost" onclick={close}>Cancel</button>
			<button class="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create'}</button>
		</footer>
	</form>
</dialog>

<style>
	.panel {
		display: flex;
		flex-direction: column;
	}

	.head {
		position: relative;
		display: grid;
		gap: 8px;
		padding: 26px 28px 20px;
		border-bottom: var(--line);
		border-radius: var(--radius) var(--radius) 0 0;
		background: var(--sunset-x);
	}

	.head h2 {
		font-size: 34px;
	}

	.close {
		position: absolute;
		top: 16px;
		right: 16px;
		display: grid;
		width: 36px;
		height: 36px;
		place-items: center;
		border: var(--line);
		border-radius: 50%;
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	.close:hover {
		background: var(--ink);
		color: var(--paper);
	}

	.body {
		gap: 20px;
		padding: 24px 28px;
	}

	.hint {
		display: block;
	}

	.foot {
		display: flex;
		justify-content: flex-end;
		gap: 12px;
		padding: 16px 28px 24px;
	}
</style>
