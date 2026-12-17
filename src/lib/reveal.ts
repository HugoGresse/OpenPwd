import { scheduleClipboardClear } from './clipboard';

export type RevealPurpose = 'view' | 'copy';
export type RevealResult =
	{ ok: true; value: string; validFor?: number; period?: number } | { ok: false; message?: string };

/**
 * Asks the server for one secret of an entry. The server writes the audit row before it
 * answers. An expired Google session sends the member to sign in again and resolves with no
 * message: the page is about to go away.
 */
export async function requestSecret(
	entryId: string,
	field: string,
	purpose: RevealPurpose
): Promise<RevealResult> {
	try {
		const response = await fetch(`/api/entries/${entryId}/reveals`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ field, purpose })
		});
		const body = (await response.json()) as {
			value?: string;
			validFor?: number;
			period?: number;
			code?: string;
			message?: string;
		};
		if (body.code === 'reauth_required') {
			window.location.assign(`/auth/google?next=${encodeURIComponent(window.location.pathname)}`);
			return { ok: false };
		}
		if (!response.ok || body.value === undefined) {
			return { ok: false, message: body.message ?? 'Could not open this secret.' };
		}
		return { ok: true, value: body.value, validFor: body.validFor, period: body.period };
	} catch {
		return { ok: false, message: 'Network error. Nothing was copied.' };
	}
}

/**
 * Safari only allows a clipboard write started inside the click itself, so the pending value
 * is handed to the clipboard as a promise instead of being awaited first.
 */
async function writeToClipboard(pending: Promise<string | undefined>): Promise<boolean> {
	if (typeof ClipboardItem === 'undefined') {
		const value = await pending;
		if (value === undefined) return false;
		await navigator.clipboard.writeText(value);
		return true;
	}
	const asBlob = pending.then((value) => {
		if (value === undefined) throw new Error('value unavailable');
		return new Blob([value], { type: 'text/plain' });
	});
	await navigator.clipboard.write([new ClipboardItem({ 'text/plain': asBlob })]);
	return true;
}

/**
 * Copies a secret and schedules the clipboard to be emptied. Must be called from the click
 * handler itself, before any await. Resolves with what to tell the member, if anything.
 */
export async function copySecret(entryId: string, field: string): Promise<RevealResult> {
	let result: RevealResult = { ok: false };
	const pending = requestSecret(entryId, field, 'copy').then((answer) => {
		result = answer;
		return answer.ok ? answer.value : undefined;
	});
	try {
		if (!(await writeToClipboard(pending))) return result;
	} catch {
		await pending;
		// The secret arrived but the browser would not take it; otherwise the server's reason.
		return result.ok ? { ok: false, message: 'The browser refused clipboard access.' } : result;
	}
	scheduleClipboardClear();
	return result;
}

/** Copies text that is not a secret, such as a username: no audit row, no clearing. */
export async function copyPlain(value: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(value);
		return true;
	} catch {
		return false;
	}
}
