/**
 * Two-factor (TOTP, RFC 6238) settings as a member types or scans them: a bare base32 key, or
 * an `otpauth://totp/…` link as found in a QR code. Shared by the browser, to check what was
 * pasted or scanned, and the server, which alone ever turns a stored key into a code.
 */

export type TotpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';

export interface TotpConfig {
	/** Base32, upper case, no padding or spaces. */
	secret: string;
	algorithm: TotpAlgorithm;
	digits: 6 | 7 | 8;
	period: number;
	issuer?: string;
	account?: string;
}

export type TotpParse = { ok: true; config: TotpConfig } | { ok: false; message: string };

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALGORITHMS: readonly TotpAlgorithm[] = ['SHA1', 'SHA256', 'SHA512'];
const MAX_INPUT = 2048;
/** Below 80 bits a key is a typo more often than a key (RFC 4226 asks for 128). */
const MIN_KEY_BYTES = 10;
const MIN_KEY_CHARS = Math.ceil((MIN_KEY_BYTES * 8) / 5);
/** The stored link must fit the encrypted blob's limit for it. */
export const MAX_TOTP_LINK = 2048;

const fail = (message: string): TotpParse => ({ ok: false, message });

export function base32Decode(input: string): Uint8Array | undefined {
	const clean = input.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
	if (clean === '') return undefined;
	const bytes: number[] = [];
	let buffer = 0;
	let bits = 0;
	for (const char of clean) {
		const value = BASE32.indexOf(char);
		if (value === -1) return undefined;
		buffer = (buffer << 5) | value;
		bits += 5;
		if (bits >= 8) {
			bits -= 8;
			bytes.push((buffer >> bits) & 0xff);
		}
	}
	return new Uint8Array(bytes);
}

export function base32Encode(bytes: Uint8Array): string {
	let out = '';
	let buffer = 0;
	let bits = 0;
	for (const byte of bytes) {
		buffer = (buffer << 8) | byte;
		bits += 8;
		while (bits >= 5) {
			bits -= 5;
			out += BASE32[(buffer >> bits) & 31];
		}
	}
	if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
	return out;
}

type KeyCheck = { ok: true; secret: string } | { ok: false; reason: 'short' | 'alphabet' };

function checkSecret(raw: string): KeyCheck {
	const bytes = base32Decode(raw);
	if (!bytes) return { ok: false, reason: 'alphabet' };
	if (bytes.length < MIN_KEY_BYTES) return { ok: false, reason: 'short' };
	return { ok: true, secret: base32Encode(bytes) };
}

/** At most `max` characters, never cutting a character made of two UTF-16 units in half. */
const takeChars = (value: string, max: number): string => Array.from(value).slice(0, max).join('');

/**
 * Whether a spreadsheet cell holds a 2FA key rather than words about 2FA ("Google
 * Authenticator", "SMS to Paul"): every letter is a valid base32 digit, so the alphabet alone
 * cannot tell. A generated key is one case only and, from 16 characters on, almost always
 * holds one of the digits 2 to 7; it may be written in groups, never in long words.
 */
export function looksLikeTotp(value: string): boolean {
	const raw = value.trim();
	if (/^otpauth:/i.test(raw)) return true;
	const compact = raw.replace(/[\s-]/g, '');
	return (
		compact.length >= MIN_KEY_CHARS &&
		/^[A-Za-z2-7]+=*$/.test(compact) &&
		/[2-7]/.test(compact) &&
		(compact === compact.toUpperCase() || compact === compact.toLowerCase()) &&
		raw.split(/[\s-]+/).every((group) => group.length <= 8 || group === compact)
	);
}

function parseLink(raw: string): TotpParse {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return fail('The 2FA link is not valid.');
	}
	if (url.host.toLowerCase() === 'hotp') {
		return fail('This is a counter-based (HOTP) key: only time-based codes are supported.');
	}
	if (url.host.toLowerCase() !== 'totp') return fail('The 2FA link is not a TOTP link.');

	const key = checkSecret(url.searchParams.get('secret') ?? '');
	if (!key.ok) return fail('The 2FA link has no valid secret key.');
	const secret = key.secret;

	const algorithm = (url.searchParams.get('algorithm') ?? 'SHA1').toUpperCase();
	if (!ALGORITHMS.includes(algorithm as TotpAlgorithm)) {
		return fail('The 2FA link uses an algorithm that is not supported.');
	}
	const digits = Number(url.searchParams.get('digits') ?? 6);
	if (digits !== 6 && digits !== 7 && digits !== 8) {
		return fail('The 2FA link asks for a code length that is not supported.');
	}
	const period = Number(url.searchParams.get('period') ?? 30);
	if (!Number.isInteger(period) || period < 10 || period > 300) {
		return fail('The 2FA link asks for a code period that is not supported.');
	}

	let label: string;
	try {
		label = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
	} catch {
		// A `%` that starts no valid escape, as in "50% off": the name is unreadable, not the key.
		label = url.pathname.replace(/^\/+/, '');
	}
	const [labelIssuer, labelAccount] = label.includes(':') ? label.split(/:(.*)/s) : ['', label];
	const issuer = url.searchParams.get('issuer') || labelIssuer || undefined;
	const account = labelAccount?.trim() || undefined;
	return {
		ok: true,
		config: {
			secret,
			algorithm: algorithm as TotpAlgorithm,
			digits,
			period,
			issuer: issuer ? takeChars(issuer.trim(), 120) : undefined,
			account: account ? takeChars(account, 320) : undefined
		}
	};
}

/** Reads what a member pasted or scanned. Never echoes the key back in a message. */
export function parseTotp(input: string): TotpParse {
	const raw = input.trim();
	if (raw === '') return fail('Paste a 2FA key or link, or scan its QR code.');
	if (raw.length > MAX_INPUT) return fail('The 2FA key is too long.');
	if (/^otpauth:/i.test(raw)) return parseLink(raw);

	const key = checkSecret(raw);
	if (key.ok) {
		return { ok: true, config: { secret: key.secret, algorithm: 'SHA1', digits: 6, period: 30 } };
	}
	return key.reason === 'short'
		? fail(`The 2FA key is too short: a key has at least ${MIN_KEY_CHARS} letters and digits.`)
		: fail('The 2FA key is not valid: it should be letters A to Z and digits 2 to 7.');
}

/** The canonical form kept in the encrypted blob. */
export function toOtpauthUri(config: TotpConfig): string {
	const label = encodeURIComponent(
		[config.issuer, config.account].filter(Boolean).join(':') || 'OpenPwd'
	);
	const params = new URLSearchParams({
		secret: config.secret,
		algorithm: config.algorithm,
		digits: String(config.digits),
		period: String(config.period)
	});
	if (config.issuer) params.set('issuer', config.issuer);
	return `otpauth://totp/${label}?${params}`;
}
