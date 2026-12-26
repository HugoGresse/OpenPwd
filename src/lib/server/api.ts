import { json } from '@sveltejs/kit';
import { toFailure } from './failures';

export const refuse = (status: number, code: string, message: string) =>
	json({ code, message }, { status });

export const isSameOrigin = (request: Request, url: URL): boolean =>
	request.headers.get('origin') === url.origin;

export function refuseFailure(error: unknown, context: string, detail: Record<string, unknown>) {
	const failure = toFailure(error);
	if (failure.status >= 500) console.error(context, { ...detail, error });
	return refuse(failure.status, failure.code, failure.message);
}
