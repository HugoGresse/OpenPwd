import { error } from '@sveltejs/kit';
import { isFaviconHost } from '#lib/favicon.ts';
import type { RequestHandler } from './$types';

// The page's CSP only loads images from this origin, and a password manager should not tell a
// third party, from every member's own address, which sites it holds logins for. The server
// asks once, from its own address, and remembers the answer.
const UPSTREAM = 'https://icons.duckduckgo.com/ip3/';
const MAX_BYTES = 100_000;
const KEEP_MS = 24 * 60 * 60_000;
const MAX_KEPT = 500;
// No SVG: opened directly, an SVG from another site would run its scripts on this origin.
const IMAGE_TYPES = new Set([
	'image/x-icon',
	'image/vnd.microsoft.icon',
	'image/png',
	'image/gif',
	'image/jpeg',
	'image/webp'
]);

type Icon = { body: Uint8Array<ArrayBuffer>; type: string } | null;
const kept = new Map<string, { icon: Icon; until: number }>();

async function fetchIcon(host: string): Promise<Icon> {
	try {
		const response = await fetch(`${UPSTREAM}${host}.ico`, { signal: AbortSignal.timeout(4000) });
		const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
		if (!response.ok || !IMAGE_TYPES.has(type)) return null;
		const body = new Uint8Array(await response.arrayBuffer());
		return body.byteLength > 0 && body.byteLength <= MAX_BYTES ? { body, type } : null;
	} catch (cause) {
		console.debug('favicon fetch failed', { host, cause });
		return null;
	}
}

async function iconOf(host: string): Promise<Icon> {
	const hit = kept.get(host);
	if (hit && hit.until > Date.now()) return hit.icon;
	const icon = await fetchIcon(host);
	if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value ?? '');
	kept.set(host, { icon, until: Date.now() + KEEP_MS });
	return icon;
}

export const GET: RequestHandler = async ({ params }) => {
	const host = params.host.toLowerCase();
	if (!isFaviconHost(host)) error(400, 'Not a host name');

	// A missing icon is an answer too: the page shows the entry's initial instead.
	const icon = await iconOf(host);
	const cache = { 'cache-control': 'private, max-age=86400' };
	if (!icon) return new Response(null, { status: 404, headers: cache });

	return new Response(icon.body, {
		headers: {
			...cache,
			'content-type': icon.type,
			'content-security-policy': "default-src 'none'; sandbox"
		}
	});
};
