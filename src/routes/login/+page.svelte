<script lang="ts">
	import { resolve } from '$app/paths';
	import Logo from '#lib/components/Logo.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<div class="shell">
	<main class="login">
		<section class="poster" aria-hidden="true">
			<div class="sun"></div>
			<p class="slogan">Shared<br />passwords,<br /><span>under the sun.</span></p>
		</section>

		<section class="card panel stack">
			<Logo size={56} />
			<div class="stack tight">
				<h1>Sign in</h1>
				<p class="muted">The password vault of the {data.domain} team.</p>
			</div>

			{#if data.error}
				<p class="alert" role="alert">{data.error}</p>
			{/if}

			{#if data.localMode}
				<form method="POST" action="/auth/dev" class="stack">
					<p class="badge badge-neutral">Local development · no Google, no real key</p>
					<label>
						Dev account name
						<input name="name" value="alice" required pattern="[a-z0-9.\-]+" autocomplete="off" />
					</label>
					<button class="btn btn-primary">Sign in as dev account</button>
				</form>
			{:else}
				<a
					class="btn btn-primary google"
					href={resolve(`/auth/google?next=${encodeURIComponent(data.next)}`)}
					data-sveltekit-reload
				>
					<span class="g" aria-hidden="true">G</span> Sign in with Google
				</a>
			{/if}
			<ul class="facts">
				<li>Only {data.domain} accounts get in.</li>
				<li>Every password is encrypted by Google Cloud KMS.</li>
				<li>Every reveal and copy is written to the audit log.</li>
			</ul>
		</section>
	</main>
	<SiteFooter />
</div>

<style>
	.shell {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
	}

	.login {
		display: grid;
		grid-template-columns: minmax(0, 1.1fr) minmax(0, 440px);
		align-items: center;
		gap: 48px;
		width: 100%;
		max-width: 1120px;
		margin: 0 auto;
		padding: 64px 32px;
		flex: 1;
	}

	.poster {
		position: relative;
		display: grid;
		min-height: 520px;
		align-items: end;
		padding: 40px;
		border: var(--line);
		border-radius: var(--radius);
		background: var(--ink);
		box-shadow: var(--lift-big);
		overflow: hidden;
		isolation: isolate;
	}

	.sun {
		position: absolute;
		z-index: -1;
		top: 40px;
		left: 50%;
		width: 360px;
		height: 360px;
		border-radius: 50%;
		background: var(--sunset);
		transform: translateX(-50%);
		mask-image: repeating-linear-gradient(
			180deg,
			#000 0 56%,
			transparent 56% 59%,
			#000 59% 68%,
			transparent 68% 72%,
			#000 72% 81%,
			transparent 81% 87%,
			#000 87% 100%
		);
	}

	.slogan {
		color: var(--paper);
		font-size: clamp(44px, 6vw, 76px);
		font-stretch: 75%;
		font-weight: 800;
		line-height: 0.9;
		text-transform: uppercase;
	}

	.slogan span {
		color: var(--sun-gold);
	}

	.panel {
		padding: 36px;
		box-shadow: var(--lift-big);
	}

	.panel h1 {
		font-size: 56px;
	}

	.google {
		min-height: 54px;
		font-size: 15px;
	}

	.g {
		display: grid;
		width: 26px;
		height: 26px;
		place-items: center;
		border-radius: 50%;
		background: #fff;
		color: var(--red);
		font-weight: 800;
	}

	.facts {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 18px 0 0;
		border-top: var(--line-soft);
		list-style: none;
		color: var(--ink-soft);
		font-size: 14px;
	}

	.facts li::before {
		margin-right: 10px;
		color: var(--red);
		font-weight: 800;
		content: '✦';
	}

	@media (max-width: 859px) {
		.login {
			grid-template-columns: minmax(0, 1fr);
			padding: 24px 16px 48px;
		}

		.poster {
			min-height: 260px;
			padding: 28px;
		}

		.sun {
			top: 20px;
			width: 220px;
			height: 220px;
		}
	}
</style>
