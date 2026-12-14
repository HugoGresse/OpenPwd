<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { parseBackup, type ParsedBackup } from '#lib/backup.ts';
	import { formatDate } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let downloading = $state(false);
	let downloadProblem = $state<string>();
	let chosen = $state<ParsedBackup>();
	let restoring = $state(false);

	const message = $derived(form && 'message' in form ? form.message : undefined);
	const restored = $derived(form && 'restored' in form ? form : undefined);
	const people = $derived(
		chosen?.problem === undefined && chosen
			? [...chosen.backup.members, ...chosen.backup.invites]
			: []
	);

	const fileNameOf = (response: Response): string =>
		/filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ??
		'openpwd-backup.json';

	function save(file: Blob, name: string) {
		const link = document.createElement('a');
		link.href = URL.createObjectURL(file);
		link.download = name;
		link.click();
		URL.revokeObjectURL(link.href);
	}

	async function download() {
		downloading = true;
		downloadProblem = undefined;
		try {
			const response = await fetch(`/api/orgs/${data.organization.id}/exports`, { method: 'POST' });
			if (response.ok) {
				save(await response.blob(), fileNameOf(response));
				void invalidateAll();
				return;
			}
			const failure = (await response.json()) as { code?: string; message?: string };
			if (failure.code === 'reauth_required') {
				window.location.assign(`/auth/google?next=${encodeURIComponent(window.location.pathname)}`);
				return;
			}
			downloadProblem = failure.message ?? 'The backup could not be downloaded.';
		} catch {
			downloadProblem = 'The backup could not be downloaded.';
		} finally {
			downloading = false;
		}
	}

	async function choose(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		chosen = file ? parseBackup(await file.text()) : undefined;
	}
</script>

<h2>Backup</h2>

<section class="card stack">
	<h3>Download a backup</h3>
	<p class="muted">
		The file holds every password of this organization, still encrypted, with its title, website and
		username, and the list of members. It can only be opened with the encryption key in Google Cloud
		KMS, but the titles and names in it can be read by anyone: keep it where only owners can reach
		it.
	</p>
	<p>
		{#if data.lastExport}
			Last backup: {formatDate(data.lastExport.created_at)}, by {data.lastExport.actor_email}.
		{:else}
			No backup was downloaded yet.
		{/if}
	</p>
	{#if downloadProblem}
		<p class="alert" role="alert">{downloadProblem}</p>
	{/if}
	<div>
		<button class="btn btn-primary" type="button" disabled={downloading} onclick={download}>
			{downloading ? 'Preparing…' : `Download ${data.entryCount} passwords`}
		</button>
	</div>
</section>

<section class="card stack">
	<h3>Restore from a backup</h3>
	<p class="muted">
		Puts back the passwords of a backup that are no longer here, as they were when it was made. A
		password that still exists is never changed, and members are not added.
	</p>

	{#if restored}
		<div class="notice stack" role="status">
			<p>
				{restored.restored} passwords restored. {restored.alreadyThere} were already here and were left
				as they are.
			</p>
			<p>
				<a href={resolve('/(app)/orgs/[orgId]', { orgId: data.organization.id })}>
					See the passwords
				</a>
			</p>
		</div>
	{/if}
	{#if message}
		<p class="alert" role="alert">{message}</p>
	{/if}

	<form
		method="POST"
		action="?/restore"
		enctype="multipart/form-data"
		class="stack"
		use:enhance={() => {
			restoring = true;
			return async ({ update }) => {
				await update();
				restoring = false;
				chosen = undefined;
			};
		}}
	>
		<label>
			Backup file
			<input type="file" name="backup" accept="application/json,.json" required onchange={choose} />
		</label>

		{#if chosen?.problem !== undefined}
			<p class="alert" role="alert">{chosen.problem}</p>
		{:else if chosen}
			<div class="stack">
				<p>
					Backup of <strong>{chosen.backup.organization.name}</strong>, made
					{formatDate(chosen.backup.exported_at)}: {chosen.backup.entries.length} passwords.
				</p>
				{#if people.length > 0}
					<details>
						<summary>{people.length} members and invites at that time</summary>
						<ul>
							{#each people as person (person.email)}
								<li>{person.email} ({person.role})</li>
							{/each}
						</ul>
					</details>
				{/if}
			</div>
		{/if}

		<div>
			<button
				class="btn btn-primary"
				type="submit"
				disabled={restoring || !chosen || chosen.problem !== undefined}
			>
				{restoring ? 'Restoring…' : 'Restore the missing passwords'}
			</button>
		</div>
	</form>
</section>
