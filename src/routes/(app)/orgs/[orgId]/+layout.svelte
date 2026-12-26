<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const sections = [
		{ route: '/(app)/orgs/[orgId]', label: 'Passwords', roles: ['owner', 'admin', 'member'] },
		{ route: '/(app)/orgs/[orgId]/members', label: 'Members', roles: ['owner', 'admin', 'member'] },
		{ route: '/(app)/orgs/[orgId]/audit', label: 'Audit log', roles: ['owner', 'admin'] },
		{ route: '/(app)/orgs/[orgId]/backup', label: 'Backup', roles: ['owner'] },
		{ route: '/(app)/orgs/[orgId]/settings', label: 'Settings', roles: ['owner'] }
	] as const;

	const visibleSections = $derived(
		sections.filter((section) => (section.roles as readonly string[]).includes(data.role))
	);
	const passwordRoutes = [`${sections[0].route}/entries`, `${sections[0].route}/import`];
	const isCurrent = (route: string) =>
		page.route.id === route ||
		(route === sections[0].route &&
			passwordRoutes.some((prefix) => page.route.id?.startsWith(prefix) === true));
</script>

<header class="org-head">
	<a class="back" href={resolve('/(app)')}>← All organizations</a>
	<div class="title">
		<h1>{data.organization.name}</h1>
		<span class="badge">{data.role}</span>
	</div>
	<nav class="tabs" aria-label="Organization sections">
		{#each visibleSections as section (section.route)}
			<a
				class="tab"
				href={resolve(section.route, { orgId: data.organization.id })}
				aria-current={isCurrent(section.route) ? 'page' : undefined}
			>
				{section.label}
			</a>
		{/each}
	</nav>
</header>

<!-- Kit reuses a page component when only its parameters change. A fresh one per address keeps
     an unlocked note or a revealed password from following the member to another entry. -->
{#key page.url.pathname}
	{@render children()}
{/key}

<style>
	.org-head {
		display: grid;
		gap: 18px;
		padding-bottom: 8px;
	}

	.back {
		width: fit-content;
		color: var(--ink-soft);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-decoration: none;
		text-transform: uppercase;
	}

	.back:hover {
		color: var(--red);
	}

	.title {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 14px;
	}

	.title h1 {
		overflow-wrap: anywhere;
		color: var(--ink);
	}

	.title .badge {
		margin-top: 8px;
	}
</style>
