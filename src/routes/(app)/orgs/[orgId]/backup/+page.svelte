<script lang="ts">
	import BackupDownload from '#lib/components/BackupDownload.svelte';
	import BackupRestore from '#lib/components/BackupRestore.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<h2>Backup</h2>

<BackupDownload
	organizationId={data.organization.id}
	entryCount={data.entryCount}
	lastExport={data.lastExport}
	trustedProjects={data.trustedProjects}
/>

<BackupRestore
	organization={data.organization}
	keyName={data.keyName}
	trustedProjects={data.trustedProjects}
/>
