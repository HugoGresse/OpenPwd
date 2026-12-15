<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		MAX_BACKUP_FILE_BYTES,
		parseBackup,
		splitForRestore,
		type BackupEntry,
		type ParsedBackup
	} from '#lib/backup.ts';
	import { countOf, formatDate } from '#lib/format.ts';
	import type { PageProps } from './$types';

	interface Failure {
		code?: string;
		message?: string;
	}

	interface PartCounts {
		restored: number;
		skipped: number;
	}

	type PartResult = PartCounts | { problem: string } | 'reauth';

	let { data }: PageProps = $props();

	let downloading = $state(false);
	let downloadProblem = $state<string>();
	let fileInput = $state<HTMLInputElement>();
	let chosen = $state<ParsedBackup>();
	let confirmedOtherOrganization = $state(false);
	let restoring = $state(false);
	let progress = $state<string>();
	let restoreProblem = $state<string>();
	let outcome = $state<PartCounts>();

	const backup = $derived(chosen?.problem === undefined ? chosen?.backup : undefined);
	const people = $derived(backup ? [...backup.members, ...backup.invites] : []);
	const fromOtherOrganization = $derived(
		backup !== undefined && backup.organization.id !== data.organization.id
	);
	const lostKeyName = $derived(
		backup?.organization.kms_key_name && backup.organization.kms_key_name !== data.keyName
			? backup.organization.kms_key_name
			: undefined
	);
	const canRestore = $derived(
		backup !== undefined && !restoring && (!fromOtherOrganization || confirmedOtherOrganization)
	);

	const signInAgain = () =>
		window.location.assign(`/auth/google?next=${encodeURIComponent(window.location.pathname)}`);

	const fileNameOf = (response: Response): string =>
		/filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ??
		'openpwd-backup.json';

	function save(file: Blob, name: string) {
		const link = document.createElement('a');
		link.href = URL.createObjectURL(file);
		link.download = name;
		document.body.append(link);
		link.click();
		link.remove();
		// Not at once: Safari reads the file after the click returns, and saves nothing if the
		// address is already gone.
		setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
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
			const failure = (await response.json()) as Failure;
			if (failure.code === 'reauth_required') return signInAgain();
			downloadProblem = failure.message ?? 'The backup could not be downloaded.';
		} catch {
			downloadProblem = 'The backup could not be downloaded.';
		} finally {
			downloading = false;
		}
	}

	async function choose(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		confirmedOtherOrganization = false;
		restoreProblem = undefined;
		outcome = undefined;
		if (!file) chosen = undefined;
		else if (file.size > MAX_BACKUP_FILE_BYTES) chosen = { problem: 'This file is too large.' };
		else chosen = parseBackup(await file.text());
	}

	async function restorePart(entries: BackupEntry[]): Promise<PartResult> {
		const response = await fetch(`/api/orgs/${data.organization.id}/restores`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ entries })
		});
		const body = (await response.json()) as Failure & Partial<PartCounts>;
		if (body.code === 'reauth_required') return 'reauth';
		if (!response.ok || body.restored === undefined || body.skipped === undefined) {
			return { problem: body.message ?? 'The backup could not be restored.' };
		}
		return { restored: body.restored, skipped: body.skipped };
	}

	/** Sending a part again restores nothing twice, so a restore that stopped is simply repeated. */
	async function restore() {
		if (!backup || !canRestore) return;
		restoring = true;
		restoreProblem = undefined;
		outcome = undefined;
		const parts = splitForRestore(backup.entries);
		const total: PartCounts = { restored: 0, skipped: 0 };
		let problem: string | undefined;
		try {
			for (const [index, entries] of parts.entries()) {
				progress = parts.length > 1 ? `part ${index + 1} of ${parts.length}` : undefined;
				const result = await restorePart(entries);
				if (result === 'reauth') return signInAgain();
				if ('problem' in result) {
					problem = result.problem;
					break;
				}
				total.restored += result.restored;
				total.skipped += result.skipped;
			}
		} catch {
			problem = 'The backup could not be sent.';
		} finally {
			restoring = false;
			progress = undefined;
			if (total.restored > 0) void invalidateAll();
		}

		if (problem === undefined) {
			outcome = total;
			chosen = undefined;
			if (fileInput) fileInput.value = '';
		} else {
			restoreProblem =
				`${problem} ${countOf(total.restored, 'password')} restored so far. ` +
				'Restore again to continue: what is already back is left as it is.';
		}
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
			{downloading ? 'Preparing…' : `Download ${countOf(data.entryCount, 'password')}`}
		</button>
	</div>
</section>

<section class="card stack">
	<h3>Restore from a backup</h3>
	<p class="muted">
		Puts back the passwords of a backup that are no longer here, as they were when it was made. A
		password that still exists is never changed, and members are not added.
	</p>

	{#if outcome}
		<div class="notice stack" role="status">
			<p>
				{countOf(outcome.restored, 'password')} restored. {outcome.skipped} already existed and
				{outcome.skipped === 1 ? 'was' : 'were'} left as {outcome.skipped === 1
					? 'it is'
					: 'they are'}.
			</p>
			<p>
				<a href={resolve('/(app)/orgs/[orgId]', { orgId: data.organization.id })}>
					See the passwords
				</a>
			</p>
		</div>
	{/if}
	{#if restoreProblem}
		<p class="alert" role="alert">{restoreProblem}</p>
	{/if}

	<form
		class="stack"
		onsubmit={(event) => {
			event.preventDefault();
			void restore();
		}}
	>
		<label>
			Backup file
			<input
				bind:this={fileInput}
				type="file"
				accept="application/json,.json"
				required
				disabled={restoring}
				onchange={choose}
			/>
		</label>

		{#if chosen?.problem !== undefined}
			<p class="alert" role="alert">{chosen.problem}</p>
		{:else if backup}
			<div class="stack">
				<p>
					Backup of <strong>{backup.organization.name}</strong>, made
					{formatDate(backup.exported_at)}: {countOf(backup.entries.length, 'password')}.
				</p>
				{#if people.length > 0}
					<details>
						<summary>{people.length} members and invites at that time</summary>
						<ul>
							{#each people as person, index (index)}
								<li>{person.email} ({person.role})</li>
							{/each}
						</ul>
					</details>
				{/if}
				{#if lostKeyName}
					<p class="alert" role="alert">
						That organization had its own encryption key, <code>{lostKeyName}</code>, and this one
						does not use it. The passwords of the backup keep that key, but new ones here will be
						encrypted with another: set <code>organizations.kms_key_name</code> first to keep them apart.
					</p>
				{/if}
				{#if fromOtherOrganization}
					<div class="alert stack" role="alert">
						<p>
							This backup was not made from <strong>{data.organization.name}</strong>. Restoring it
							puts its passwords here, where every member of
							<strong>{data.organization.name}</strong> can open them.
						</p>
						<label class="check">
							<input type="checkbox" bind:checked={confirmedOtherOrganization} />
							Restore the passwords of “{backup.organization.name}” into “{data.organization.name}”
						</label>
					</div>
				{/if}
			</div>
		{/if}

		<div>
			<button class="btn btn-primary" type="submit" disabled={!canRestore}>
				{restoring
					? `Restoring${progress ? `, ${progress}` : ''}…`
					: 'Restore the missing passwords'}
			</button>
		</div>
	</form>
</section>
