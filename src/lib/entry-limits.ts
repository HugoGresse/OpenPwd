/** Sizes an entry may have, shared by the server's validation and the import review. */
export const ENTRY_LIMITS = {
	title: 120,
	url: 2048,
	username: 320,
	password: 1000,
	note: 10_000,
	fields: 30,
	fieldLabel: 60,
	fieldValue: 4000
} as const;
