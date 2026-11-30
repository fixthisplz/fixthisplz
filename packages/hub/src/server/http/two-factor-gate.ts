import { createMiddleware } from "hono/factory";
import { hubErrors } from "../../shared/errors.js";
import { requiresTwoFactor } from "../auth/two-factor.js";
import type { HubDatabase } from "../db/database.js";
import type { HubEnv } from "./env.js";
import { fail } from "./errors.js";

// What an admin held by the requirement may still reach: who they are, the two-factor setup, signing out, and the
// public documents the dashboard loads first (whether the hub needs its setup, the API reference's document).
const OPEN = [
	/^GET \/api\/v1\/me$/,
	/^(GET|POST) \/api\/v1\/me\/two-factor(\/[a-z-]+)?$/,
	/^POST \/api\/v1\/sign-out$/,
	/^GET \/api\/v1\/(setup|openapi\.json)$/,
];

/**
 * Middleware on `/api/v1/*`, after the caller is read (spec §6.2): while the hub requires two-factor for admins, an
 * admin without it, by session or by key, gets `403 hub_two_factor_required` everywhere but the `OPEN` routes. Read
 * on every request, so a member promoted to admin is held at once.
 */
export function twoFactorGate(db: HubDatabase) {
	return createMiddleware<HubEnv>(async (c, next) => {
		const caller = c.get("caller");
		const route = `${c.req.method} ${c.req.path}`;
		if (caller && requiresTwoFactor(db, caller.user.id) && !OPEN.some((open) => open.test(route))) {
			return fail(c, hubErrors.twoFactorRequired, "Turn two-factor on first: the hub requires it of admins.");
		}
		await next();
	});
}
