import { createHmac } from 'node:crypto';
import { base32Decode, type TotpConfig } from '../totp';

export interface TotpCode {
	code: string;
	/** Seconds the code stays valid, at least 1. */
	validFor: number;
}

/** RFC 6238: HOTP (RFC 4226) over the number of periods since the Unix epoch. */
export function totpCode(config: TotpConfig, now: number = Date.now()): TotpCode {
	const key = base32Decode(config.secret);
	if (!key) throw new Error('Stored 2FA key is not base32');

	const seconds = Math.floor(now / 1000);
	const counter = Math.floor(seconds / config.period);
	const message = Buffer.alloc(8);
	message.writeBigUInt64BE(BigInt(counter));

	const digest = createHmac(config.algorithm.toLowerCase(), key).update(message).digest();
	const offset = (digest.at(-1) ?? 0) & 0x0f;
	const binary = digest.readUInt32BE(offset) & 0x7fffffff;
	const code = String(binary % 10 ** config.digits).padStart(config.digits, '0');

	return { code, validFor: config.period - (seconds % config.period) };
}
