import { describe, expect, it } from 'vitest';
import { base32Encode, type TotpAlgorithm } from '../totp';
import { totpCode } from './totp-code';

// RFC 6238, appendix B: the same ASCII seed repeated to the hash's key size, 8 digits.
const seed = (length: number) =>
	base32Encode(new TextEncoder().encode('1234567890'.repeat(7).slice(0, length)));
const SEEDS: Record<TotpAlgorithm, string> = {
	SHA1: seed(20),
	SHA256: seed(32),
	SHA512: seed(64)
};

describe('totpCode', () => {
	it.each([
		[59, 'SHA1', '94287082'],
		[59, 'SHA256', '46119246'],
		[59, 'SHA512', '90693936'],
		[1111111109, 'SHA1', '07081804'],
		[1111111109, 'SHA256', '68084774'],
		[1234567890, 'SHA512', '93441116'],
		[2000000000, 'SHA1', '69279037'],
		[20000000000, 'SHA256', '77737706']
	] as const)('at %i s with %s gives %s', (time, algorithm, expected) => {
		const result = totpCode(
			{ secret: SEEDS[algorithm], algorithm, digits: 8, period: 30 },
			time * 1000
		);
		expect(result.code).toBe(expected);
	});

	it('says how long the code stays valid', () => {
		const config = { secret: SEEDS.SHA1, algorithm: 'SHA1', digits: 6, period: 30 } as const;
		expect(totpCode(config, 59_000).validFor).toBe(1);
		expect(totpCode(config, 60_000).validFor).toBe(30);
		expect(totpCode(config, 60_000).code).toMatch(/^\d{6}$/);
	});
});
