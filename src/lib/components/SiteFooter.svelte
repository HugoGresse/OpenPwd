<script lang="ts">
	import Logo from './Logo.svelte';

	const year = new Date().getFullYear();
</script>

<footer class="footer">
	<div class="inner">
		<div class="top">
			<div class="pitch">
				<Logo size={44} />
				<p>
					The shared password vault of Sunny Tech. Encrypted by Google Cloud KMS, opened only by the
					people of the organization, and every reveal written to the audit log.
				</p>
			</div>
			<nav aria-label="Footer">
				<!-- eslint-disable svelte/no-navigation-without-resolve -- external sites -->
				<a href="https://sunny-tech.io" target="_blank" rel="noopener noreferrer">Sunny Tech ↗</a>
				<a href="https://github.com/HugoGresse/OpenPwd" target="_blank" rel="noopener noreferrer">
					Source code ↗
				</a>
				<a
					href="https://github.com/HugoGresse/OpenPwd#security-model"
					target="_blank"
					rel="noopener noreferrer"
				>
					Security model ↗
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</nav>
		</div>
		<p class="giant" aria-hidden="true">#SeaTechAndSun</p>
		<div class="bottom">
			<span>© {year} Sunny Tech · MIT licence</span>
			<span>Made in Montpellier, under the sun ☀︎</span>
		</div>
	</div>
</footer>

<style>
	.footer {
		margin-top: auto;
		border-top: var(--line);
		background: var(--red);
		color: #fff;
		overflow: hidden;
	}

	.inner {
		max-width: 1120px;
		margin: 0 auto;
		padding: 48px 32px 28px;
	}

	.top {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 32px;
	}

	.pitch {
		display: grid;
		gap: 14px;
		max-width: 460px;
	}

	.pitch :global(.word b) {
		color: var(--sun-gold);
	}

	.pitch p {
		color: rgba(255, 255, 255, 0.86);
	}

	nav {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	nav a {
		color: #fff;
		font-size: 14px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-decoration: none;
		text-transform: uppercase;
	}

	nav a:hover {
		color: var(--sun-gold);
	}

	.giant {
		margin: 40px 0 8px;
		color: rgba(255, 255, 255, 0.16);
		font-size: clamp(48px, 12.5vw, 148px);
		font-stretch: 75%;
		font-weight: 800;
		letter-spacing: -0.02em;
		line-height: 0.85;
		text-transform: uppercase;
		white-space: nowrap;
	}

	.bottom {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 8px;
		padding-top: 18px;
		border-top: 2px solid rgba(255, 255, 255, 0.3);
		color: rgba(255, 255, 255, 0.8);
		font-size: 13px;
	}

	@media (max-width: 639px) {
		.inner {
			padding: 36px 16px 24px;
		}
	}
</style>
