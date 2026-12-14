<script lang="ts">
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '$app/forms';
	import { entryProblem, parseFreeText, type ReviewedEntry } from '#lib/free-text-import.ts';
	import { MAX_IMPORT_ROWS } from '#lib/import.ts';

	interface Props {
		entries: ReviewedEntry[];
		importing: boolean;
		onimport: SubmitFunction;
	}

	let { entries = $bindable(), importing, onimport }: Props = $props();

	let text = $state('');
	let overflow = $state(0);
	let searched = $state(false);

	const problems = $derived(entries.map(entryProblem));
	const problemCount = $derived(problems.filter(Boolean).length);
	const guessCount = $derived(entries.filter((entry) => entry.guessed).length);
	const ready = $derived(entries.length > 0 && problemCount === 0 && guessCount === 0);

	function findEntries() {
		const result = parseFreeText(text);
		entries = result.entries.map((entry) => ({ ...entry, id: crypto.randomUUID() }));
		overflow = result.overflow;
		searched = true;
	}

	const removeEntry = (id: string) => {
		entries = entries.filter((entry) => entry.id !== id);
	};
</script>

<p class="muted">
	Paste the text as it is. Leave an empty line between two passwords, or keep one per line (<span
		class="mono"
	>
		Bank: jo / s3cret
	</span>). Lines such as <span class="mono">login: …</span> or
	<span class="mono">mot de passe : …</span> are recognised; the rest is guessed. Nothing is saved
	until you have checked the result below. Up to {MAX_IMPORT_ROWS} passwords at a time.
</p>
<label>
	Pasted text
	<textarea rows="8" spellcheck="false" autocomplete="off" bind:value={text}></textarea>
</label>
<div class="row">
	<button
		type="button"
		class="btn btn-secondary"
		disabled={text.trim() === ''}
		onclick={findEntries}
	>
		{entries.length > 0 ? 'Read the text again' : 'Find the passwords'}
	</button>
	{#if entries.length > 0}
		<span class="muted">Reading again discards the corrections below.</span>
	{/if}
</div>

{#if searched && entries.length === 0}
	<p class="alert" role="alert">No password was found in this text.</p>
{/if}
{#if overflow > 0}
	<p class="alert" role="alert">
		{overflow} more were found and left out: import these {MAX_IMPORT_ROWS} first, then paste the rest.
	</p>
{/if}

{#if entries.length > 0}
	<p class="muted">
		{entries.length}
		{entries.length === 1 ? 'password' : 'passwords'} found. Correct what was guessed wrong, and remove
		what is not a password.
	</p>
	<!-- Outside the form on purpose: Enter in one of these fields must not import everything. -->
	<ol class="entries">
		{#each entries as entry, index (entry.id)}
			<li class="card entry">
				<div class="spread">
					<strong>{index + 1}. {entry.title || 'Untitled'}</strong>
					<div class="row">
						{#if problems[index]}
							<span class="problem">{problems[index]}</span>
						{:else if entry.guessed}
							<label class="check confirm">
								<input type="checkbox" onchange={() => (entry.guessed = false)} />
								<span>The password is the right one</span>
							</label>
						{:else}
							<span class="badge">ready</span>
						{/if}
						<button
							type="button"
							class="btn btn-small btn-danger"
							onclick={() => removeEntry(entry.id)}
						>
							Remove
						</button>
					</div>
				</div>
				<div class="grid">
					<label>Title <input maxlength="120" bind:value={entry.title} /></label>
					<label>Website <input maxlength="2048" bind:value={entry.url} /></label>
					<label>Username <input maxlength="320" bind:value={entry.username} /></label>
					<label>
						Password
						<input class="mono" maxlength="1000" spellcheck="false" bind:value={entry.password} />
					</label>
				</div>
				{#each entry.fields as field, position (field)}
					<div class="field">
						<label>Field name <input maxlength="60" bind:value={field.label} /></label>
						<label>
							Secret value
							<input class="mono" maxlength="4000" spellcheck="false" bind:value={field.value} />
						</label>
						<button
							type="button"
							class="btn btn-small btn-secondary"
							onclick={() => {
								entry.fields = entry.fields.filter((_, at) => at !== position);
							}}
						>
							Remove field
						</button>
					</div>
				{/each}
				<label>
					Secret note
					<textarea rows="2" maxlength="10000" spellcheck="false" bind:value={entry.note}
					></textarea>
				</label>
			</li>
		{/each}
	</ol>
{/if}

<form method="POST" action="?/reviewed" class="row" use:enhance={onimport}>
	<input type="hidden" name="rows" value={JSON.stringify(entries)} />
	<button class="btn btn-primary" disabled={!ready || importing}>
		{importing ? 'Importing…' : 'Import'}
	</button>
	{#if problemCount > 0}
		<span class="problem">
			Fix {problemCount}
			{problemCount === 1 ? 'entry' : 'entries'} before importing.
		</span>
	{:else if guessCount > 0}
		<span class="problem">
			{guessCount}
			{guessCount === 1 ? 'password was' : 'passwords were'} picked among several words. Check each one
			and tick it.
		</span>
	{/if}
</form>

<style>
	textarea,
	.mono {
		font-family: var(--mono);
	}

	.entries {
		display: flex;
		flex-direction: column;
		gap: 16px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.entry {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 16px;
	}

	.entry textarea {
		min-height: 64px;
	}

	.confirm {
		color: var(--red);
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px;
	}

	.field {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto;
		align-items: end;
		gap: 16px;
	}

	.problem {
		color: var(--red);
	}

	@media (max-width: 639px) {
		.grid,
		.field {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
