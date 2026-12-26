<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { MAX_BACKUP_FILE_BYTES, parseBackup, type TrustedProjects } from '#lib/backup.ts';
	import { countOf, formatDate } from '#lib/format.ts';

	interface Props {
		organizationId: string;
		entryCount: number;
		lastExport: { created_at: string; actor_email: string } | null;
		trustedProjects: TrustedProjects;
	}

	let { organizationId, entryCount, lastExport, trustedProjects }: Props = $props();

	let downloading = $state(false);
	let problem = $state<string>();
	let warnings = $state<string[]>([]);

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

	/** Read back like a restore would: a backup must not turn out unusable the day it is needed. */
	function keep(text: string, name: string) {
		const parsed = parseBackup(text, trustedProjects);
		if (parsed.problem !== undefined) {
			problem = 'The backup arrived incomplete and was not saved. Download it again.';
			return;
		}
		const file = new Blob([text], { type: 'application/json' });
		save(file, name);
		warnings = parsed.backup.refused.map(({ title, reason }) => `“${title}” (${reason})`);
		if (file.size > MAX_BACKUP_FILE_BYTES) {
			problem = 'The backup was saved, but it is too large to be restored from this page.';
		}
	}

	async function download() {
		downloading = true;
		problem = undefined;
		warnings = [];
		try {
			const response = await fetch(`/api/orgs/${organizationId}/exports`, { method: 'POST' });
			if (response.ok) {
				keep(await response.text(), fileNameOf(response));
				return;
			}
			const failure = (await response.json()) as { code?: string; message?: string };
			if (failure.code === 'reauth_required') {
				window.location.assign(`/auth/google?next=${encodeURIComponent(window.location.pathname)}`);
				return;
			}
			problem = failure.message ?? 'The backup could not be downloaded.';
		} catch {
			problem = 'The backup could not be downloaded.';
		} finally {
			downloading = false;
			void invalidateAll();
		}
	}
</script>

<section class="card stack">
	<h3>Download a backup</h3>
	<p class="muted">
		The file holds every password of this organization and its earlier versions, still encrypted,
		with its title, website and username, and the list of members. It can only be opened with the
		encryption key in Google Cloud KMS, but the titles and names in it can be read by anyone: keep
		it where only owners can reach it.
	</p>
	<p>
		{#if lastExport}
			Last backup requested: {formatDate(lastExport.created_at)}, by {lastExport.actor_email}.
		{:else}
			No backup was requested yet.
		{/if}
	</p>
	{#if problem}
		<p class="alert" role="alert">{problem}</p>
	{/if}
	{#if warnings.length > 0}
		<div class="alert stack" role="alert">
			<p>
				The backup was saved, but {countOf(warnings.length, 'password')} in it could not be restored from
				this page. Save them again by hand, then download a new backup:
			</p>
			<ul>
				{#each warnings as warning, index (index)}
					<li>{warning}</li>
				{/each}
			</ul>
		</div>
	{/if}
	<div>
		<button class="btn btn-primary" type="button" disabled={downloading} onclick={download}>
			{downloading ? 'Preparing…' : `Download ${countOf(entryCount, 'password')}`}
		</button>
	</div>
</section>
