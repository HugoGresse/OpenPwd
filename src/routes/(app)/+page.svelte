<script lang="ts">
	import { resolve } from '$app/paths';
	import NewOrganizationDialog from '#lib/components/NewOrganizationDialog.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const tones = ['gold', 'coral', 'pink', 'sea'] as const;
	const initials = (name: string) =>
		name
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((word) => word.charAt(0).toUpperCase())
			.join('');
</script>

<section class="hero">
	<div class="copy">
		<span class="eyebrow">Sunny Tech · password vault</span>
		<h1>Your<br />organizations</h1>
		<p>
			{data.organizations.length === 0
				? 'No vault yet. Open one, or ask an owner to add you.'
				: `${data.organizations.length} vault${data.organizations.length > 1 ? 's' : ''} you can open. Every password you reveal or copy is written to the audit log.`}
		</p>
		<div>
			<NewOrganizationDialog allowedDomain={data.allowedDomain}>
				{#snippet trigger(open)}
					<button type="button" class="btn big" onclick={open}>
						<span aria-hidden="true">＋</span> New organization
					</button>
				{/snippet}
			</NewOrganizationDialog>
		</div>
	</div>
	<div class="sun" aria-hidden="true"></div>
</section>

{#if data.organizations.length > 0}
	<ul class="orgs">
		{#each data.organizations as organization, index (organization.id)}
			<li>
				<a
					class="org tone-{tones[index % tones.length]}"
					href={resolve('/(app)/orgs/[orgId]', { orgId: organization.id })}
				>
					<span class="mark" aria-hidden="true">{initials(organization.name ?? '')}</span>
					<span class="info">
						<span class="name">{organization.name}</span>
						<!-- Anyone may create an organization that everybody joins: say whose it is. -->
						<span class="origin">
							created by {organization.creator?.email ?? 'a former member'}
						</span>
						<span class="row tags">
							<span class="badge">{organization.role}</span>
							{#if organization.auto_join}
								<span class="badge badge-sea">Open to everyone</span>
							{/if}
						</span>
					</span>
					<span class="arrow" aria-hidden="true">→</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.hero {
		position: relative;
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: 24px;
		padding: 44px 40px;
		border: var(--line);
		border-radius: var(--radius);
		background: var(--ink);
		color: var(--paper);
		box-shadow: var(--lift-big);
		overflow: hidden;
		isolation: isolate;
	}

	.copy {
		display: grid;
		gap: 18px;
		max-width: 620px;
	}

	.eyebrow {
		color: var(--sun-gold);
	}

	.hero h1 {
		font-size: clamp(52px, 9vw, 104px);
	}

	.hero p {
		color: rgba(255, 244, 230, 0.8);
		font-size: 17px;
	}

	.big {
		min-height: 54px;
		padding: 14px 28px;
		font-size: 15px;
		box-shadow: 4px 4px 0 var(--sun-gold);
	}

	.big:hover {
		box-shadow: 6px 6px 0 var(--sun-gold);
	}

	.big:active {
		box-shadow: 0 0 0 var(--sun-gold);
	}

	/* The sun setting behind the title, cut by the same horizon lines as the logo. */
	.sun {
		position: absolute;
		z-index: -1;
		top: -60px;
		right: -70px;
		width: 440px;
		height: 440px;
		border-radius: 50%;
		background: var(--sunset);
		mask-image: repeating-linear-gradient(
			180deg,
			#000 0 62%,
			transparent 62% 64%,
			#000 64% 72%,
			transparent 72% 75.5%,
			#000 75.5% 84%,
			transparent 84% 89%,
			#000 89% 100%
		);
		opacity: 0.95;
	}

	.orgs {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
		gap: 22px;
		margin: 8px 0 0;
		padding: 0;
		list-style: none;
	}

	.org {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 14px;
		height: 100%;
		padding: 20px 18px;
		border: var(--line);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--ink);
		text-decoration: none;
		box-shadow: var(--lift);
		transition:
			transform 160ms var(--ease),
			box-shadow 160ms var(--ease);
	}

	.org:hover {
		color: var(--ink);
		transform: translate(-3px, -3px);
		box-shadow: 7px 7px 0 var(--ink);
	}

	.mark {
		display: grid;
		width: 58px;
		height: 58px;
		place-items: center;
		border: var(--line);
		border-radius: 16px;
		font-size: 26px;
		font-stretch: 75%;
		font-weight: 800;
		transform: rotate(-4deg);
		transition: transform 200ms var(--ease);
	}

	.org:hover .mark {
		transform: rotate(3deg) scale(1.05);
	}

	.tone-gold .mark {
		background: var(--sun-gold);
	}

	.tone-coral .mark {
		background: var(--sun-coral);
	}

	.tone-pink .mark {
		background: var(--sun-pink);
		color: #fff;
	}

	.tone-sea .mark {
		background: var(--sea);
		color: #fff;
	}

	.info {
		display: grid;
		gap: 6px;
		min-width: 0;
	}

	.name {
		font-size: 25px;
		font-stretch: 75%;
		font-weight: 800;
		line-height: 1;
		overflow-wrap: break-word;
		hyphens: auto;
		text-transform: uppercase;
	}

	.origin {
		overflow: hidden;
		color: var(--ink-soft);
		font-size: 13px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tags {
		gap: 6px;
		margin-top: 4px;
	}

	.arrow {
		font-size: 28px;
		font-weight: 800;
		transition: transform 160ms var(--ease);
	}

	.org:hover .arrow {
		transform: translateX(4px);
		color: var(--red);
	}

	@media (max-width: 639px) {
		.hero {
			padding: 32px 22px;
		}

		.sun {
			width: 260px;
			height: 260px;
			top: -70px;
			right: -80px;
		}

		.orgs {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
