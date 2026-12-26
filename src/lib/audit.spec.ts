import { describe, expect, it } from 'vitest';
import { describeEvent } from './audit';

describe('describeEvent', () => {
	it('names the copied field and the entry', () => {
		const event = { action: 'secret.copy', entry_title: 'Bank', detail: { field: 'password' } };

		expect(describeEvent(event)).toBe('Copied password of “Bank”');
	});

	it('still reads well once the entry is gone', () => {
		expect(describeEvent({ action: 'entry.delete', entry_title: null, detail: {} })).toBe(
			'Deleted “deleted entry”'
		);
	});

	it('counts the passwords of a backup, one or many', () => {
		const exported = (entries: unknown) =>
			describeEvent({ action: 'org.export', entry_title: null, detail: { entries } });

		expect(exported(1)).toBe('Downloaded a backup of 1 password');
		expect(exported(40)).toBe('Downloaded a backup of 40 passwords');
		expect(exported(undefined)).toBe('Downloaded a backup of ? passwords');
		expect(
			describeEvent({
				action: 'org.export',
				entry_title: null,
				detail: { entries: 2, earlier_versions: 1 }
			})
		).toBe('Downloaded a backup of 2 passwords and 1 earlier version');
	});

	it('falls back to the raw action for an unknown event or malformed detail', () => {
		expect(describeEvent({ action: 'future.event', entry_title: null, detail: null })).toBe(
			'future.event'
		);
		expect(describeEvent({ action: 'member.add', entry_title: null, detail: [] })).toBe(
			'Added ? as ?'
		);
	});
});
