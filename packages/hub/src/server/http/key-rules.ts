import { createMiddleware } from "hono/factory";
import { hubErrors } from "../../shared/errors.js";
import type { HubEnv } from "./env.js";
import { fail } from "./errors.js";

const READS = new Set(["GET", "HEAD"]);

/**
 * Middleware on `/api/v1/*`, after the caller is read (spec §6.5): a read-only API key may only read, so every other
 * method, the read-like `POST`s included, answers `403 hub_key_read_only`.
 */
export const keyRules = createMiddleware<HubEnv>(async (c, next) => {
	if (c.get("caller")?.key?.readOnly && !READS.has(c.req.method)) {
		return fail(c, hubErrors.keyReadOnly, "This API key is read-only.");
	}
	await next();
});

/**
 * Route middleware of the session-only routes (spec §6.5: setup, sign-in and out, the e-mailed links, the password,
 * sessions and keys): an API key answers `403 hub_key_not_allowed`. Such a route also says `"x-session-only": true`.
 */
export const sessionOnly = createMiddleware<HubEnv>(async (c, next) => {
	if (c.get("caller")?.key) return fail(c, hubErrors.keyNotAllowed, "Sign in to do this; an API key cannot.");
	await next();
});

/** Spread into a session-only route's `createRoute()`: the OpenAPI document marks it, as `sessionOnly` enforces. */
export const SESSION_ONLY = { "x-session-only": true } as const;
