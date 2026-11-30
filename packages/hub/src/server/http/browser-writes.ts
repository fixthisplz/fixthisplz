import { createHmac } from "node:crypto";
import { createMiddleware } from "hono/factory";
import { hubErrors } from "../../shared/errors.js";
import { sameSecret } from "../crypto.js";
import type { HubEnv } from "./env.js";
import { fail } from "./errors.js";

/** The header the dashboard sends the CSRF token in. */
export const CSRF_HEADER = "x-csrf-token";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** The CSRF token of a session: an HMAC of its token, so it needs no storage and dies with the session. */
export function csrfTokenFor(csrfKey: Buffer, sessionToken: string): string {
	return createHmac("sha256", csrfKey).update(sessionToken).digest("base64url");
}

/**
 * Guards browser writes (spec §7.2, §9): every write needs an `Origin` equal to the hub's, and a write made with a
 * session also needs that session's CSRF token. A request made with an API key is not a browser's (browsers never add a
 * `Bearer sk_…` header on their own, and the API answers no CORS), so it skips both. Routes registered before it (the public
 * report endpoint) are not guarded.
 */
export function guardBrowserWrites(hubUrl: string, csrfKey: Buffer) {
	const hubOrigin = new URL(hubUrl).origin;
	return createMiddleware<HubEnv>(async (c, next) => {
		if (SAFE_METHODS.has(c.req.method) || c.get("caller")?.key) return next();
		if (c.req.header("origin") !== hubOrigin) {
			return fail(c, hubErrors.originRefused, "This request must come from the hub's own pages.");
		}
		const session = c.get("caller")?.session;
		const token = c.req.header(CSRF_HEADER) ?? "";
		if (session && !sameSecret(csrfTokenFor(csrfKey, session.token), token)) {
			return fail(
				c,
				hubErrors.csrfInvalid,
				"The CSRF token is missing or does not match the session; reload the page.",
			);
		}
		return next();
	});
}
