import { countOf } from './format';

export interface AuditEvent {
	action: string;
	entry_title: string | null;
	detail: unknown;
}

const detailOf = (event: AuditEvent): Record<string, unknown> =>
	typeof event.detail === 'object' && event.detail !== null && !Array.isArray(event.detail)
		? (event.detail as Record<string, unknown>)
		: {};

const text = (value: unknown): string =>
	typeof value === 'string' || typeof value === 'number' ? String(value) : '?';

const entryName = (event: AuditEvent) => `“${event.entry_title ?? 'deleted entry'}”`;

const counted = (value: unknown, noun: string): string =>
	typeof value === 'number' ? countOf(value, noun) : `? ${noun}s`;

/** Earlier versions are secrets too, some still in use elsewhere: the log says they left. */
const describeExport = (detail: Record<string, unknown>): string =>
	`Downloaded a backup of ${counted(detail.entries, 'password')}` +
	(detail.earlier_versions ? ` and ${counted(detail.earlier_versions, 'earlier version')}` : '');

const DESCRIPTIONS: Record<string, (event: AuditEvent, detail: Record<string, unknown>) => string> =
	{
		'org.create': (_, detail) => `Created the organization ${text(detail.name)}`,
		'org.export': (_, detail) => describeExport(detail),
		'org.auto_join': (_, detail) =>
			detail.enabled === true
				? 'Opened the organization to everyone who signs in'
				: 'Stopped new accounts from joining automatically',
		'org.slack': (_, detail) =>
			detail.notify === 'off'
				? 'Switched Slack notifications off'
				: `Set Slack notifications on ${detail.notify === 'reveal' ? 'every reveal and copy' : 'every copy'}`,
		'member.join': (_, detail) => `Joined automatically as ${text(detail.role)}`,
		'member.add': (_, detail) => `Added ${text(detail.email)} as ${text(detail.role)}`,
		'member.role': (_, detail) => `Changed a role from ${text(detail.from)} to ${text(detail.to)}`,
		'member.remove': (_, detail) => `Removed ${text(detail.email)}`,
		'invite.add': (_, detail) => `Invited ${text(detail.email)} as ${text(detail.role)}`,
		'invite.claim': (_, detail) => `Joined through an invite as ${text(detail.role)}`,
		'invite.remove': (_, detail) => `Cancelled the invite of ${text(detail.email)}`,
		'entry.create': (event) => `Created ${entryName(event)}`,
		'entry.update': (event) => `Edited ${entryName(event)}`,
		'entry.delete': (event) => `Deleted ${entryName(event)}`,
		'entry.restore': (event) => `Restored ${entryName(event)} from a backup`,
		'secret.view': (event, detail) => `Revealed ${text(detail.field)} of ${entryName(event)}`,
		'secret.copy': (event, detail) => `Copied ${text(detail.field)} of ${entryName(event)}`,
		'secret.edit': (event) => `Opened ${entryName(event)} for editing`
	};

export const describeEvent = (event: AuditEvent): string =>
	DESCRIPTIONS[event.action]?.(event, detailOf(event)) ?? event.action;
