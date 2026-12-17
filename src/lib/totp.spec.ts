import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, looksLikeTotp, parseTotp, toOtpauthUri } from './totp';

const KEY = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

describe('base32', () => {
	it('round-trips bytes', () => {
		const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255, 9]);
		expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
	});

	it('refuses characters outside the alphabet', () => {
		expect(base32Decode('ABC1')).toBeUndefined();
	});
});

describe('parseTotp', () => {
	it('accepts a bare key with spaces and lower case', () => {
		const parsed = parseTotp('jbsw y3dp ehpk 3pxp jbsw y3dp ehpk 3pxp');
		expect(parsed).toEqual({
			ok: true,
			config: { secret: KEY, algorithm: 'SHA1', digits: 6, period: 30 }
		});
	});

	it('reads an otpauth link with issuer, account and settings', () => {
		const parsed = parseTotp(
			`otpauth://totp/Mailchimp:contact%40sunny-tech.io?secret=${KEY}&issuer=Mailchimp&algorithm=SHA256&digits=8&period=60`
		);
		expect(parsed).toEqual({
			ok: true,
			config: {
				secret: KEY,
				algorithm: 'SHA256',
				digits: 8,
				period: 60,
				issuer: 'Mailchimp',
				account: 'contact@sunny-tech.io'
			}
		});
	});

	it('round-trips through the stored link', () => {
		const first = parseTotp(`otpauth://totp/GitHub:bot?secret=${KEY}&issuer=GitHub`);
		if (!first.ok) throw new Error(first.message);
		expect(parseTotp(toOtpauthUri(first.config))).toEqual(first);
	});

	it.each([
		['', 'Paste a 2FA key'],
		['not a key!', 'not valid'],
		['ABCD', 'too short'],
		[`otpauth://hotp/x?secret=${KEY}&counter=1`, 'HOTP'],
		['otpauth://totp/x?issuer=y', 'no valid secret'],
		[`otpauth://totp/x?secret=${KEY}&algorithm=MD5`, 'algorithm'],
		[`otpauth://totp/x?secret=${KEY}&digits=4`, 'code length'],
		[`otpauth://totp/x?secret=${KEY}&period=1`, 'period']
	])('refuses %j', (input, message) => {
		const parsed = parseTotp(input);
		expect(parsed.ok).toBe(false);
		if (!parsed.ok) expect(parsed.message).toContain(message);
	});

	it('reads a link whose name holds a stray percent sign instead of throwing', () => {
		const parsed = parseTotp(`otpauth://totp/50%25%20off:bob?secret=${KEY}`);
		expect(parsed.ok).toBe(true);
		const broken = parseTotp(`otpauth://totp/50% off:bob?secret=${KEY}`);
		expect(broken.ok).toBe(true);
		const latin1 = parseTotp(`otpauth://totp/Caf%E9:me?secret=${KEY}`);
		expect(latin1.ok).toBe(true);
	});

	it('never cuts a character in half when it shortens a name', () => {
		const parsed = parseTotp(
			`otpauth://totp/x?secret=${KEY}&issuer=${'a'.repeat(119)}${encodeURIComponent('😀')}`
		);
		if (!parsed.ok) throw new Error(parsed.message);
		expect(() => toOtpauthUri(parsed.config)).not.toThrow();
		expect(parsed.config.issuer?.endsWith('😀')).toBe(true);
	});

	it('never repeats the key in an error', () => {
		const parsed = parseTotp(`otpauth://totp/x?secret=${KEY}&digits=4`);
		expect(parsed.ok || parsed.message.includes(KEY)).toBe(false);
	});
});

describe('looksLikeTotp', () => {
	it.each([
		'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
		'jbsw y3dp ehpk 3pxp jbsw y3dp ehpk 3pxp',
		'JBSW-Y3DP-EHPK-3PXP',
		'otpauth://totp/x?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
	])('takes %j for a key', (value) => {
		expect(looksLikeTotp(value)).toBe(true);
	});

	it.each([
		'Google Authenticator',
		'Authy on the office phone',
		'authy on the office phone',
		'SMS sur le portable de Jean',
		'Oui',
		'ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEF'
	])('takes %j for words, not a key', (value) => {
		expect(looksLikeTotp(value)).toBe(false);
	});
});
