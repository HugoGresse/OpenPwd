<script lang="ts">
	import { readQrCode } from '#lib/qr.ts';
	import { parseTotp } from '#lib/totp.ts';

	interface Props {
		/** Edit mode: the entry already has a key, which is never sent to the browser. */
		configured?: boolean;
	}

	let { configured = false }: Props = $props();

	let value = $state('');
	// svelte-ignore state_referenced_locally
	let editing = $state(!configured);
	let removing = $state(false);
	let scanning = $state(false);
	let scanError = $state<string>();
	let dragging = $state(false);
	/** Set once the field is left: a key typed by hand is not "invalid" while it is typed. */
	let settled = $state(false);
	let fileInput = $state<HTMLInputElement>();

	const parsed = $derived(value.trim() === '' ? undefined : parseTotp(value));
	const showProblem = $derived(settled || /^otpauth:/i.test(value.trim()));
	const summary = $derived.by(() => {
		if (!parsed?.ok) return undefined;
		const { issuer, account, digits, period } = parsed.config;
		const who = [issuer, account].filter(Boolean).join(' · ');
		return `${who ? `${who} — ` : ''}${digits}-digit code every ${period} s`;
	});

	async function scan(file: Blob | undefined) {
		if (!file) return;
		if (!file.type.startsWith('image/')) {
			scanError = 'That is not an image. Use a screenshot or a photo of the QR code.';
			return;
		}
		scanning = true;
		scanError = undefined;
		try {
			const text = await readQrCode(file);
			if (!text) scanError = 'No QR code found in this image. Try a sharper or tighter crop.';
			else if (!/^otpauth:/i.test(text)) scanError = 'This QR code is not a 2FA setup code.';
			else {
				value = text;
				settled = true;
			}
		} catch {
			scanError = 'The image could not be read.';
		} finally {
			scanning = false;
			if (fileInput) fileInput.value = '';
		}
	}

	const imageIn = (files: FileList | undefined) =>
		[...(files ?? [])].find((file) => file.type.startsWith('image/'));

	/**
	 * A screenshot pasted anywhere in the field: the most direct path from a setup page. Text
	 * wins over an image: spreadsheets and documents put a picture of a copied cell next to it.
	 */
	function onpaste(event: ClipboardEvent) {
		if (event.clipboardData?.getData('text/plain').trim()) {
			scanError = undefined;
			return;
		}
		const image = imageIn(event.clipboardData?.files);
		if (!image) return;
		event.preventDefault();
		void scan(image);
	}

	/** Only an image is taken over: dropped text lands in the field as usual. */
	function ondrop(event: DragEvent) {
		dragging = false;
		const image = imageIn(event.dataTransfer?.files);
		if (!image) return;
		event.preventDefault();
		void scan(image);
	}

	function stopEditing() {
		value = '';
		scanError = undefined;
		settled = false;
		editing = false;
	}
</script>

<fieldset class="totp stack tight">
	<legend>Two-factor authentication (2FA)</legend>

	{#if !editing}
		{#if removing}
			<input type="hidden" name="removeTotp" value="on" />
			<p class="state off">The 2FA key will be removed when you save.</p>
			<div class="row">
				<button type="button" class="btn btn-small" onclick={() => (removing = false)}>
					Keep it
				</button>
			</div>
		{:else}
			<p class="state on">
				<span aria-hidden="true">✓</span> A 2FA key is set up. It is never shown, only the codes made
				from it.
			</p>
			<div class="row">
				<button
					type="button"
					class="btn btn-small"
					onclick={() => {
						scanError = undefined;
						editing = true;
					}}
				>
					Replace
				</button>
				<button type="button" class="btn btn-small btn-danger" onclick={() => (removing = true)}>
					Remove
				</button>
			</div>
		{/if}
	{:else}
		<div
			class="drop"
			class:dragging
			role="group"
			aria-label="2FA key or QR code"
			{onpaste}
			{ondrop}
			ondragover={(event) => {
				event.preventDefault();
				dragging = true;
			}}
			ondragleave={() => (dragging = false)}
		>
			<label>
				Key or setup link
				<input
					name="totp"
					class="mono"
					autocomplete="off"
					spellcheck="false"
					maxlength="2048"
					placeholder="JBSW Y3DP EHPK 3PXP… or otpauth://totp/…"
					bind:value
					oninput={() => (scanError = undefined)}
					onblur={() => (settled = value.trim() !== '')}
				/>
			</label>
			<div class="row">
				<button
					type="button"
					class="btn btn-small"
					disabled={scanning}
					onclick={() => fileInput?.click()}
				>
					<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
						<path
							d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4M8 8h3v3H8zM13 13h3v3h-3zM13 8h3M8 13v3"
						/>
					</svg>
					{scanning ? 'Reading…' : 'Scan a QR code'}
				</button>
				<span class="muted hint">or paste a screenshot of it here (⌘V / Ctrl+V), or drop it</span>
				{#if configured}
					<button type="button" class="btn btn-small btn-ghost" onclick={stopEditing}>
						Cancel
					</button>
				{/if}
			</div>
			<!-- On a phone, an image picker offers the camera: no camera permission is needed. -->
			<input
				bind:this={fileInput}
				class="sr-only"
				type="file"
				accept="image/*"
				tabindex="-1"
				aria-hidden="true"
				onchange={(event) => scan(event.currentTarget.files?.[0])}
			/>
		</div>

		{#if scanError}
			<p class="state bad" role="alert">{scanError}</p>
		{:else if parsed && !parsed.ok && showProblem}
			<p class="state bad" role="status">{parsed.message}</p>
		{:else if summary}
			<p class="state on" role="status"><span aria-hidden="true">✓</span> {summary}</p>
		{:else}
			<p class="muted hint">
				Optional. On the site's 2FA setup page, choose the authenticator app option and scan its QR
				code here. Everyone who can open this entry can then get its codes, and each code shown or
				copied is recorded in the audit log.
			</p>
		{/if}
	{/if}
</fieldset>

<style>
	.totp {
		padding: 18px;
		border: 1.5px dashed var(--ink);
		border-radius: var(--radius-small);
	}

	legend {
		padding: 0 6px;
		margin-left: -6px;
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.drop {
		display: grid;
		gap: 12px;
		border-radius: var(--radius-small);
		transition: background-color 150ms var(--ease);
	}

	.drop.dragging {
		background: var(--gold-tint);
		outline: 2px dashed var(--red);
		outline-offset: 6px;
	}

	.hint {
		font-size: 13px;
	}

	.state {
		font-size: 14px;
		font-weight: 600;
	}

	.state.on {
		color: var(--sea);
	}

	.state.off,
	.state.bad {
		color: var(--red-deep);
	}

	svg {
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
</style>
