import { AsyncLocalStorage } from "node:async_hooks";
import { createMiddleware } from "hono/factory";

/** The API key a request was made with, as the audit names it (spec §11.4): never its secret. */
export type Via = { key: string; prefix: string };

const requests = new AsyncLocalStorage<{ via?: Via }>();

/** Middleware: what the rest of the request does (its awaits included) shares one context. */
export const withRequestContext = createMiddleware((_c, next) => requests.run({}, next));

/** Records the key of the request in progress, which every audit entry it writes then names. */
export function setVia(via: Via): void {
	const context = requests.getStore();
	if (!context) throw new Error("setVia() outside a request");
	context.via = via;
}

/** The key of the request in progress, if it was made with one; undefined outside a request (jobs, start-up). */
export function currentVia(): Via | undefined {
	return requests.getStore()?.via;
}
