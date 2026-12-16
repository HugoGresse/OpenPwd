import { isParsableUrl } from './url';

const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** A public DNS name, lower case: no IP address, no port, no single-label host. */
export const isFaviconHost = (value: string): boolean => HOSTNAME.test(value);

/**
 * The host whose icon stands for an entry, from the address its members typed: with or without
 * a scheme, with any path. Undefined when there is no usable public host name.
 */
export function faviconHost(url: string | null | undefined): string | undefined {
	const trimmed = url?.trim();
	if (!trimmed) return undefined;
	const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
	if (!isParsableUrl(withScheme)) return undefined;
	const { protocol, hostname } = new URL(withScheme);
	if (protocol !== 'https:' && protocol !== 'http:') return undefined;
	const host = hostname.toLowerCase().replace(/^www\./, '');
	return isFaviconHost(host) ? host : undefined;
}

/** What an entry without an icon shows instead: the first letter of its title. */
export const monogram = (title: string): string =>
	(title.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase();
