<script lang="ts">
	interface Props {
		size?: number;
		wordmark?: boolean;
	}

	let { size = 40, wordmark = true }: Props = $props();

	// Several logos can share a page: the gradient and mask ids must not collide.
	const uid = $props.id();
</script>

<span class="logo">
	<svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
		<defs>
			<linearGradient id="sun-{uid}" x1="0" y1="0" x2="0" y2="1">
				<stop offset="0" stop-color="#FFC152" />
				<stop offset="1" stop-color="#EF5E68" />
			</linearGradient>
			<mask id="horizon-{uid}">
				<rect width="64" height="64" fill="#fff" />
				<rect y="41" width="64" height="2" />
				<rect y="47" width="64" height="3" />
				<rect y="54" width="64" height="4" />
			</mask>
		</defs>
		<g mask="url(#horizon-{uid})">
			<circle cx="32" cy="32" r="30" fill="url(#sun-{uid})" />
			<path fill="#1B1016" d="M32 14a9 9 0 0 0-4.6 16.74L24.5 52h15l-2.9-21.26A9 9 0 0 0 32 14Z" />
		</g>
	</svg>
	{#if wordmark}
		<span class="word">Open<b>Pwd</b></span>
	{/if}
</span>

<style>
	.logo {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		color: inherit;
	}

	svg {
		flex: none;
	}

	.word {
		font-size: 26px;
		font-stretch: 75%;
		font-weight: 800;
		letter-spacing: -0.01em;
		line-height: 1;
		text-transform: uppercase;
	}

	b {
		color: var(--red);
		font-weight: 800;
	}
</style>
