<script lang="ts">
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<h1>Organizations</h1>

{#if data.organizations.length === 0}
	<p class="card muted">
		You are not a member of any organization yet. Create one, or ask an owner to add you.
	</p>
{:else}
	<ul class="orgs">
		{#each data.organizations as organization (organization.id)}
			<li>
				<a
					class="card org spread"
					href={resolve('/(app)/orgs/[orgId]', { orgId: organization.id })}
				>
					<div>
						<h2>{organization.name}</h2>
						<!-- Anyone may create an organization that everybody joins: say whose it is. -->
						<span class="muted origin">
							{organization.auto_join ? 'Open to everyone · ' : ''}created by
							{organization.creator?.email ?? 'a former member'}
						</span>
					</div>
					<span class="badge">{organization.role}</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}

<section class="card stack">
	<h2>New organization</h2>
	{#if form?.message}
		<p class="alert" role="alert">{form.message}</p>
	{/if}
	<form method="POST" action="?/create" class="stack" use:enhance>
		<label>
			Name
			<input name="name" required maxlength="80" placeholder="Treasury, Communication…" />
		</label>
		<label class="check">
			<input type="checkbox" name="autoJoin" />
			<span>
				Everyone at {data.allowedDomain} joins automatically
				<span class="muted hint">
					Accounts that already signed in are added now, the others at their first sign-in, all as
					members. Leave it off for passwords only a few people should see.
				</span>
			</span>
		</label>
		<div><button class="btn btn-primary">Create</button></div>
	</form>
</section>

<style>
	.orgs {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
		gap: 16px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.org {
		color: var(--navy);
	}

	.org:hover {
		border-color: var(--purple);
		text-decoration: none;
	}

	.hint {
		display: block;
	}

	.origin {
		font-size: 14px;
	}
</style>
