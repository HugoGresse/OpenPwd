<script lang="ts">
	import { faviconHost, monogram } from '#lib/favicon.ts';

	interface Props {
		url: string | null;
		title: string;
		size?: 'small' | 'large';
	}

	let { url, title, size = 'small' }: Props = $props();

	const host = $derived(faviconHost(url));
	let failed = $state(false);

	// Not an `onerror` attribute: on the server Svelte renders it as an inline handler, which the
	// CSP refuses. An icon that failed before hydration is caught by the `complete` check.
	function watchLoad(img: HTMLImageElement) {
		const fail = () => (failed = true);
		if (img.complete && img.naturalWidth === 0) fail();
		img.addEventListener('error', fail);
		return () => img.removeEventListener('error', fail);
	}
</script>

<span class="tile {size}" aria-hidden="true">
	{#if host && !failed}
		<img src="/favicons/{host}" alt="" loading="lazy" {@attach watchLoad} />
	{:else}
		<span class="letter">{monogram(title)}</span>
	{/if}
</span>

<style>
	.tile {
		display: grid;
		flex: none;
		width: 46px;
		height: 46px;
		place-items: center;
		border: var(--line);
		border-radius: 12px;
		background: var(--surface);
		box-shadow: 2px 2px 0 var(--ink);
		overflow: hidden;
	}

	.tile.large {
		width: 72px;
		height: 72px;
		border-radius: 18px;
		box-shadow: var(--lift);
	}

	img {
		width: 58%;
		height: 58%;
		object-fit: contain;
	}

	.letter {
		display: grid;
		width: 100%;
		height: 100%;
		place-items: center;
		background: var(--sunset);
		font-size: 22px;
		font-stretch: 75%;
		font-weight: 800;
	}

	.large .letter {
		font-size: 36px;
	}
</style>
