import { projectOfKey } from './kms-key.ts';

const PROJECT_ID = /^[a-z0-9-]+$/;

/** `KMS_TRUSTED_PROJECTS`: Google Cloud project ids, separated by commas or spaces. */
export function parseTrustedProjects(raw: string | undefined): string[] {
	const projects = (raw ?? '').split(/[\s,]+/).filter(Boolean);
	const invalid = projects.find((project) => !PROJECT_ID.test(project));
	if (invalid !== undefined) {
		throw new Error(`KMS_TRUSTED_PROJECTS: "${invalid}" is not a Google Cloud project id`);
	}
	return projects;
}

/** Projects whose keys any organization may keep: the default key's, and the listed ones. */
export const trustedProjectsOf = (
	defaultKeyName: string | undefined,
	listed: readonly string[]
): string[] => [...new Set([...(defaultKeyName ? [projectOfKey(defaultKeyName)] : []), ...listed])];
