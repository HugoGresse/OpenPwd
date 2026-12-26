<script lang="ts">
	import { onDestroy } from 'svelte';
	import { beforeNavigate, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		MAX_BACKUP_FILE_BYTES,
		parseBackup,
		type BackupEntry,
		type ParsedBackup,
		type TrustedProjects
	} from '#lib/backup.ts';
	import { countOf } from '#lib/format.ts';
	import {
		restoreBackup,
		type PartCounts,
		type PartResult,
		type RestoreOutcome
	} from '#lib/restore.ts';
	import BackupSummary from './BackupSummary.svelte';

	interface Props {
		organization: { id: string; name: string };
		keyName: string | null;
		trustedProjects: TrustedProjects;
	}

	let { organization, keyName, trustedProjects }: Props = $props();

	let fileInput = $state<HTMLInputElement>();
	let chosen = $state.raw<ParsedBackup>();
	let confirmedOtherOrganization = $state(false);
	let restoring = $state(false);
	let progress = $state<string>();
	let outcome = $state.raw<RestoreOutcome>();
	let lastChoice = 0;
	const leaving = new AbortController();

	const backup = $derived(chosen?.problem === undefined ? chosen?.backup : undefined);
	const fromOtherOrganization = $derived(
		backup !== undefined && backup.organization.id !== organization.id
	);
	const lostKeyName = $derived(
		fromOtherOrganization &&
			backup?.organization.kms_key_name &&
			backup.organization.kms_key_name !== keyName
			? backup.organization.kms_key_name
			: undefined
	);
	const canRestore = $derived(
		backup !== undefined &&
			backup.entries.length > 0 &&
			!restoring &&
			(!fromOtherOrganization || confirmedOtherOrganization)
	);
	const incomplete = $derived(
		outcome !== undefined && (outcome.stopped !== undefined || outcome.failed.length > 0)
	);
	const needsAttention = $derived(incomplete || (outcome?.elsewhere ?? 0) > 0);

	beforeNavigate((navigation) => {
		if (!restoring) return;
		// Closing the tab shows the browser's own question when the navigation is cancelled.
		if (navigation.type === 'leave') navigation.cancel();
		else if (!confirm('The restore is not finished. Leave and stop it?')) navigation.cancel();
	});
	onDestroy(() => leaving.abort());

	const signInAgain = () =>
		window.location.assign(`/auth/google?next=${encodeURIComponent(window.location.pathname)}`);

	async function read(file: File): Promise<ParsedBackup> {
		if (file.size > MAX_BACKUP_FILE_BYTES) return { problem: 'This file is too large.' };
		try {
			return parseBackup(await file.text(), trustedProjects);
		} catch {
			return { problem: 'This file could not be read.' };
		}
	}

	async function choose(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		const choice = ++lastChoice;
		// Before the read: the previous file must not stay ready to restore under the new name.
		chosen = undefined;
		confirmedOtherOrganization = false;
		outcome = undefined;
		if (!file) return;
		const parsed = await read(file);
		if (choice === lastChoice) chosen = parsed;
	}

	async function send(entries: BackupEntry[]): Promise<PartResult> {
		let response: Response;
		try {
			response = await fetch(`/api/orgs/${organization.id}/restores`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ entries })
			});
		} catch {
			return 'unreachable';
		}
		const body = (await response.json().catch(() => ({}))) as Partial<PartCounts> & {
			code?: string;
			message?: string;
		};
		if (body.code === 'reauth_required') return 'signed-out';
		const { restored, existing, elsewhere } = body;
		if (!response.ok || restored === undefined) {
			return { problem: body.message ?? `The server answered ${response.status}.` };
		}
		return { restored, existing: existing ?? 0, elsewhere: elsewhere ?? 0 };
	}

	async function restore() {
		if (!backup || !canRestore) return;
		restoring = true;
		outcome = undefined;
		const result = await restoreBackup(backup.entries, {
			send,
			signal: leaving.signal,
			onPart: (part, of) => (progress = of > 1 ? `part ${part} of ${of}` : undefined)
		});
		restoring = false;
		progress = undefined;
		if (leaving.signal.aborted) return;

		outcome = result;
		// The counts can be short: a part whose answer was lost may have been restored.
		void invalidateAll();
		if (!incomplete) {
			chosen = undefined;
			if (fileInput) fileInput.value = '';
		}
	}
</script>

<section class="card stack">
	<h3>Restore from a backup</h3>
	<p class="muted">
		Puts back the passwords of a backup that no longer exist, as they were when it was made. A
		password that still exists is never changed, and members are not added.
	</p>

	{#if outcome}
		<div
			class="stack {needsAttention ? 'alert' : 'notice'}"
			role={needsAttention ? 'alert' : 'status'}
		>
			{#if outcome.stopped === 'signed-out'}
				<p>
					Your session expired and the restore is not finished. Sign in, choose the file and restore
					again: what is already back is left as it is.
				</p>
				<div><button class="btn" type="button" onclick={signInAgain}>Sign in again</button></div>
			{:else if outcome.stopped === 'unreachable'}
				<p>
					The connection was lost and the restore is not finished. Restore again to continue: what
					is already back is left as it is. The last passwords sent may be back without being
					counted here.
				</p>
			{/if}
			<p>{countOf(outcome.restored, 'password')} restored.</p>
			{#if outcome.existing > 0}
				<p>{countOf(outcome.existing, 'password')} already here, left unchanged.</p>
			{/if}
			{#if outcome.elsewhere > 0}
				<p>
					{countOf(outcome.elsewhere, 'password')} not restored: another organization has them, or had
					them and you do not own it. If they were restored there by mistake, delete them there first.
				</p>
			{/if}
			{#each outcome.failed as failure, index (index)}
				<details>
					<summary>
						{countOf(failure.titles.length, 'password')} not restored: {failure.problem}
					</summary>
					<ul>
						{#each failure.titles as title, position (position)}
							<li>{title}</li>
						{/each}
					</ul>
				</details>
			{/each}
			{#if outcome.failed.length > 0 && !outcome.stopped}
				<p>Restore again to retry those: what is already back is left as it is.</p>
			{/if}
			{#if outcome.shortened.length > 0}
				<p>
					Sent without their oldest earlier versions, which were too large: {outcome.shortened.join(
						', '
					)}.
				</p>
			{/if}
			{#if outcome.restored + outcome.existing > 0}
				<p>
					<a href={resolve('/(app)/orgs/[orgId]', { orgId: organization.id })}>See the passwords</a>
				</p>
			{/if}
		</div>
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
				<BackupSummary {backup} />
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
							This backup was not made from <strong>{organization.name}</strong>. Restoring it puts
							the passwords that no longer exist here, where every member of
							<strong>{organization.name}</strong> can open them. Those that still exist in another organization
							stay there.
						</p>
						<label class="check">
							<input
								type="checkbox"
								disabled={restoring}
								bind:checked={confirmedOtherOrganization}
							/>
							Restore the passwords of “{backup.organization.name}” into “{organization.name}”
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
