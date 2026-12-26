<script lang="ts">
	import type { Backup } from '#lib/backup.ts';
	import { countOf, formatDate } from '#lib/format.ts';

	let { backup }: { backup: Backup } = $props();

	const people = $derived([...backup.members, ...backup.invites]);
	const settings = $derived(backup.organization);
	const SLACK: Record<string, string> = {
		reveal: 'every time a secret is opened',
		copy: 'only when the Copy button is used'
	};
</script>

<p>
	Backup of <strong>{settings.name}</strong>, made {formatDate(backup.exported_at)}: {countOf(
		backup.entries.length,
		'password'
	)}.
</p>
<details>
	<summary>Members and settings at that time</summary>
	<ul>
		{#each people as person, index (index)}
			<li>{person.email} ({person.role})</li>
		{/each}
		<li>Slack notifications: {SLACK[settings.slack_notify] ?? 'never'}</li>
		<li>Open to everyone who signs in: {settings.auto_join ? 'yes' : 'no'}</li>
		{#if settings.removed.length > 0}
			<li>
				Removed, or left: {settings.removed.join(', ')}. Opening a new organization to everyone
				brings them back in: remove them again there.
			</li>
		{/if}
	</ul>
</details>
{#if backup.refused.length > 0}
	<div class="alert stack" role="alert">
		<p>{countOf(backup.refused.length, 'password')} of this file cannot be restored:</p>
		<ul>
			{#each backup.refused as entry, index (index)}
				<li>“{entry.title}” ({entry.reason})</li>
			{/each}
		</ul>
	</div>
{/if}
