import type { TrustedProjects } from '../backup';
import { projectOfKey } from '../kms-key';
import type { CipherSettings } from './crypto/resolve-cipher';

/** Projects whose keys may be named by a backup: the deployment's, and the organization's own. */
export const trustedProjects = (
	{ mode, defaultKeyName }: Pick<CipherSettings, 'mode' | 'defaultKeyName'>,
	organizationKeyName: string | null
): TrustedProjects =>
	mode === 'google'
		? [defaultKeyName, organizationKeyName]
				.filter((name) => typeof name === 'string' && name !== '')
				.map((name) => projectOfKey(String(name)))
		: null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * An entry without a key name follows the key in force. Elsewhere, or later, that is another
 * key: the file names the one that encrypted it.
 */
export function nameEveryKey(
	backup: unknown,
	{ mode, defaultKeyName }: Pick<CipherSettings, 'mode' | 'defaultKeyName'>
): unknown {
	if (mode !== 'google') return backup;
	if (!isRecord(backup) || !Array.isArray(backup.entries)) return backup;
	const organization = isRecord(backup.organization) ? backup.organization : {};
	const inForce = organization.kms_key_name ?? defaultKeyName ?? null;
	const named = (secret: unknown): unknown =>
		isRecord(secret) ? { ...secret, kms_key_name: secret.kms_key_name ?? inForce } : secret;

	return {
		...backup,
		entries: backup.entries.map((entry: unknown) =>
			isRecord(entry) && Array.isArray(entry.versions)
				? { ...(named(entry) as object), versions: entry.versions.map(named) }
				: named(entry)
		)
	};
}
