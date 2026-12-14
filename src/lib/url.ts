/** `URL.canParse`, which Safari only has since version 17. */
export function isParsableUrl(value: string, base?: string): boolean {
	try {
		return Boolean(new URL(value, base));
	} catch {
		return false;
	}
}
