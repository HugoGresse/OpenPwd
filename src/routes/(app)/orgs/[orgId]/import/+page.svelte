<script lang="ts">
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import FreeTextImport from '#lib/components/FreeTextImport.svelte';
	import type { ReviewedEntry } from '#lib/free-text-import.ts';
	import { MAX_IMPORT_ROWS, parseImport } from '#lib/import.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const modes = [
		{ id: 'table', label: 'A table' },
		{ id: 'text', label: 'Free text' }
	] as const;

	let mode = $state<(typeof modes)[number]['id']>('table');
	let table = $state('');
	let entries = $state<ReviewedEntry[]>([]);
	let importCount = $state(0);
	let importing = $state(false);

	const preview = $derived(parseImport(table));
	// One id per row for as long as the pasted text stays the same: importing it a second time
	// after a timeout then skips the rows that were already saved.
	const rowIds = $derived(preview.rows.map(() => crypto.randomUUID()));
	const problemCount = $derived(preview.rows.filter((row) => row.problem).length);
	const ready = $derived(preview.rows.length > 0 && problemCount === 0 && !preview.problem);
	const message = $derived(form && 'message' in form ? form.message : undefined);
	const imported = $derived(
		form && 'imported' in form && !('message' in form) ? form.imported : undefined
	);

	const importReviewed: SubmitFunction = () => {
		importing = true;
		return async ({ result, update }) => {
			await update({ reset: false });
			importing = false;
			if (result.type === 'success') {
				entries = [];
				importCount += 1;
			}
			// What was saved before a failure leaves the list: the rest stays to be fixed.
			else if (result.type === 'failure' && typeof result.data?.imported === 'number') {
				entries = entries.slice(result.data.imported);
			}
		};
	};
</script>

<h2>Import passwords</h2>

{#if imported !== undefined}
	<div class="notice stack" role="status">
		<p>{imported} passwords imported and encrypted.</p>
		<p>
			Now delete the document they came from, including its version history, and change the
			passwords that were stored in it: anyone who had the document still knows them.
		</p>
		<p>
			<a href={resolve('/(app)/orgs/[orgId]', { orgId: data.organization.id })}>
				See the imported passwords
			</a>
		</p>
	</div>
{/if}
{#if message}
	<p class="alert" role="alert">{message}</p>
{/if}

<div class="row" role="group" aria-label="What you are pasting">
	{#each modes as option (option.id)}
		<button
			type="button"
			class="btn btn-small"
			class:btn-primary={mode === option.id}
			class:btn-secondary={mode !== option.id}
			aria-pressed={mode === option.id}
			onclick={() => (mode = option.id)}
		>
			{option.label}
		</button>
	{/each}
</div>

{#if mode === 'text'}
	<div class="card stack">
		<!-- A fresh component after each import: the pasted text must not stay on screen. -->
		{#key importCount}
			<FreeTextImport bind:entries {importing} onimport={importReviewed} />
		{/key}
	</div>
{:else}
	<form
		method="POST"
		action="?/table"
		class="card stack"
		autocomplete="off"
		use:enhance={() => {
			importing = true;
			return async ({ result, update }) => {
				await update({ reset: false });
				importing = false;
				if (result.type === 'success') table = '';
			};
		}}
	>
		<p class="muted">
			Copy the table from your document or spreadsheet and paste it below, one password per row.
			Columns in order: title, website, username, password, note. With a header row (Title, URL,
			Username, Password, Note) the order is free, a 2FA column holding a key or an otpauth:// link
			sets up two-factor codes, and any other column becomes a secret field. Up to {MAX_IMPORT_ROWS}
			rows at a time.
		</p>
		<label>
			Pasted table
			<textarea name="table" rows="8" spellcheck="false" bind:value={table}></textarea>
		</label>
		<input type="hidden" name="ids" value={JSON.stringify(rowIds)} />

		{#if preview.problem}
			<p class="alert" role="alert">{preview.problem}</p>
		{/if}

		{#if preview.rows.length > 0}
			<p class="muted">
				{preview.rows.length}
				{preview.rows.length === 1 ? 'row' : 'rows'} found. Check that this matches your table.
			</p>
			<div class="table-wrap">
				<table>
					<thead>
						<tr>
							<th>Line</th>
							<th>Title</th>
							<th>Website</th>
							<th>Username</th>
							<th>Password</th>
							<th>Extras</th>
							<th>Status</th>
						</tr>
					</thead>
					<tbody>
						{#each preview.rows as row (row.line)}
							<tr>
								<td class="muted">{row.line}</td>
								<td>{row.title || '—'}</td>
								<td class="muted">{row.url || '—'}</td>
								<td class="muted">{row.username || '—'}</td>
								<td class="mono">{row.password ? '••••••' : '—'}{row.totp ? ' + 2FA' : ''}</td>
								<td class="muted">
									{[...row.fields.map((field) => field.label), ...(row.note ? ['note'] : [])].join(
										', '
									) || '—'}
								</td>
								<td>
									{#if row.problem}
										<span class="problem">{row.problem}</span>
									{:else}
										<span class="badge">ready</span>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}

		<div class="row">
			<button class="btn btn-primary" disabled={!ready || importing}>
				{importing ? 'Importing…' : 'Import'}
			</button>
			{#if problemCount > 0}
				<span class="problem">
					Fix {problemCount}
					{problemCount === 1 ? 'row' : 'rows'} before importing.
				</span>
			{/if}
		</div>
	</form>
{/if}

<style>
	textarea {
		font-family: var(--mono);
		white-space: pre;
	}

	.problem {
		color: var(--red);
	}
</style>
