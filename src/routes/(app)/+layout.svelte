<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { clearClipboardNow } from '#lib/clipboard.ts';
	import Logo from '#lib/components/Logo.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const initial = $derived(data.user.email?.charAt(0).toUpperCase() ?? '?');
	const onHome = $derived(page.route.id === '/(app)');
</script>

<svelte:window onpagehide={clearClipboardNow} />

<div class="shell">
	<header class="topbar">
		<div class="inner">
			<a class="brand" href={resolve('/(app)')} aria-label="OpenPwd, all organizations">
				<Logo size={38} />
			</a>
			<nav class="nav" aria-label="Main">
				<a href={resolve('/(app)')} aria-current={onHome ? 'page' : undefined}>Organizations</a>
			</nav>
			<form method="POST" action="/auth/logout" class="who" onsubmit={clearClipboardNow}>
				<span class="avatar" aria-hidden="true">{initial}</span>
				<span class="email">{data.user.email}</span>
				<button class="btn btn-small">Sign out</button>
			</form>
		</div>
	</header>

	<main class="container stack">
		{@render children()}
	</main>

	<SiteFooter />
</div>

<style>
	.shell {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
	}

	.topbar {
		position: sticky;
		top: 0;
		z-index: 100;
		border-bottom: var(--line);
		background: rgba(255, 244, 230, 0.92);
		backdrop-filter: blur(10px);
	}

	.topbar::before {
		display: block;
		height: 6px;
		background: var(--sunset-x);
		content: '';
	}

	.inner {
		display: flex;
		align-items: center;
		gap: 28px;
		max-width: 1120px;
		min-height: 72px;
		margin: 0 auto;
		padding: 8px 32px;
	}

	.brand {
		color: var(--ink);
		text-decoration: none;
	}

	.brand:hover {
		color: var(--ink);
	}

	.brand:hover :global(svg) {
		transform: rotate(-8deg) scale(1.06);
	}

	.brand :global(svg) {
		transition: transform 200ms var(--ease);
	}

	.nav {
		display: flex;
		gap: 20px;
		flex: 1;
	}

	.nav a {
		position: relative;
		padding: 6px 0;
		color: var(--ink);
		font-size: 14px;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-decoration: none;
		text-transform: uppercase;
	}

	.nav a::after {
		position: absolute;
		right: 0;
		bottom: 0;
		left: 0;
		height: 3px;
		border-radius: 3px;
		background: var(--red);
		content: '';
		transform: scaleX(0);
		transform-origin: left;
		transition: transform 180ms var(--ease);
	}

	.nav a:hover::after,
	.nav a[aria-current='page']::after {
		transform: scaleX(1);
	}

	.who {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}

	.avatar {
		display: grid;
		flex: none;
		width: 34px;
		height: 34px;
		place-items: center;
		border: var(--line);
		border-radius: 50%;
		background: var(--sunset);
		font-weight: 800;
	}

	.email {
		overflow: hidden;
		color: var(--ink-soft);
		font-size: 13px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	@media (max-width: 719px) {
		.inner {
			gap: 12px;
			padding: 8px 16px;
		}

		.nav,
		.email {
			display: none;
		}

		.who {
			margin-left: auto;
		}

		.who .btn {
			width: auto;
		}
	}
</style>
