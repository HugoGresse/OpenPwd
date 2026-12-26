import { describe, expect, it } from 'vitest';
import { nameEveryKey, trustedProjects } from './backup-keys';

const key = (project: string, name = 'vault') =>
	`projects/${project}/locations/europe-west1/keyRings/ring/cryptoKeys/${name}`;
const google = { mode: 'google', defaultKeyName: key('ours') } as const;
const local = { mode: 'local', defaultKeyName: undefined } as const;

describe('trustedProjects', () => {
	it('names the project of the deployment and the one of the organization', () => {
		expect(trustedProjects(google, key('board'))).toEqual(['ours', 'board']);
		expect(trustedProjects(google, null)).toEqual(['ours']);
	});

	it('sets no limit without Google keys', () => {
		expect(trustedProjects(local, null)).toBeNull();
	});
});

describe('nameEveryKey', () => {
	const backupOf = (organizationKey: string | null) => ({
		organization: { name: 'Treasury', kms_key_name: organizationKey },
		entries: [
			{ title: 'Old', kms_key_name: null, versions: [{ kms_key_name: null }] },
			{ title: 'Recent', kms_key_name: key('ours', 'other'), versions: [] }
		]
	});

	it('names the default key where none was recorded', () => {
		expect(nameEveryKey(backupOf(null), google)).toMatchObject({
			entries: [
				{ kms_key_name: key('ours'), versions: [{ kms_key_name: key('ours') }] },
				{ kms_key_name: key('ours', 'other') }
			]
		});
	});

	it('names the key of the organization when it has its own', () => {
		expect(nameEveryKey(backupOf(key('board')), google)).toMatchObject({
			entries: [{ kms_key_name: key('board') }, { kms_key_name: key('ours', 'other') }]
		});
	});

	it('changes nothing without Google keys', () => {
		const backup = backupOf(null);

		expect(nameEveryKey(backup, local)).toBe(backup);
	});
});
