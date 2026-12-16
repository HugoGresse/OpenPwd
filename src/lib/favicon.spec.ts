import { describe, expect, it } from 'vitest';
import { faviconHost, isFaviconHost, monogram } from './favicon';

describe('faviconHost', () => {
	it.each([
		['https://www.github.com/login', 'github.com'],
		['http://Mail.Google.com', 'mail.google.com'],
		['bank.example.org/account', 'bank.example.org'],
		['  ovh.com  ', 'ovh.com']
	])('reads %s as %s', (url, host) => {
		expect(faviconHost(url)).toBe(host);
	});

	it.each([
		null,
		'',
		'localhost:5173',
		'http://192.168.1.1/admin',
		'ftp://files.example.org',
		'javascript:alert(1)',
		'not a url'
	])('has no host for %s', (url) => {
		expect(faviconHost(url)).toBeUndefined();
	});
});

describe('isFaviconHost', () => {
	it('refuses anything that would change the icon service address', () => {
		expect(isFaviconHost('example.org')).toBe(true);
		expect(isFaviconHost('example.org/../x')).toBe(false);
		expect(isFaviconHost('example.org?x=1')).toBe(false);
		expect(isFaviconHost('10.0.0.1')).toBe(false);
	});
});

describe('monogram', () => {
	it('takes the first letter or digit', () => {
		expect(monogram('  « mailchimp »')).toBe('M');
		expect(monogram('1password')).toBe('1');
		expect(monogram('—')).toBe('?');
	});
});
