import { describe, expect, it } from 'vitest';
import { parseTrustedProjects, trustedProjectsOf } from './kms-projects';

describe('parseTrustedProjects', () => {
	it('reads project ids separated by commas or spaces', () => {
		expect(parseTrustedProjects('former-vault, board-keys  old')).toEqual([
			'former-vault',
			'board-keys',
			'old'
		]);
	});

	it('is empty when the variable is not set', () => {
		expect(parseTrustedProjects(undefined)).toEqual([]);
		expect(parseTrustedProjects(' ')).toEqual([]);
	});

	it('refuses a key name or anything else that is not a project id', () => {
		expect(() => parseTrustedProjects('projects/p/locations/l')).toThrow('not a Google Cloud');
		expect(() => parseTrustedProjects('ok, Not_Ok')).toThrow('"Not_Ok"');
	});
});

describe('trustedProjectsOf', () => {
	const key = 'projects/ours/locations/europe-west1/keyRings/ring/cryptoKeys/vault';

	it('trusts the project of the default key and the listed ones, once each', () => {
		expect(trustedProjectsOf(key, ['former', 'ours'])).toEqual(['ours', 'former']);
	});

	it('trusts only the listed ones when there is no default key', () => {
		expect(trustedProjectsOf(undefined, ['former'])).toEqual(['former']);
	});
});
