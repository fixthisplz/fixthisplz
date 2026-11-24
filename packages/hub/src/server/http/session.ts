import { createMiddleware } from "hono/factory";
import { hubErrors } from "../../shared/errors.js";
import type { HubAuth } from "../auth/auth.js";
import type { HubEnv, SignedIn } from "./env.js";
import { fail } from "./errors.js";

/**
 * Reads the session cookie into `c.var.signedIn`. When Better Auth renews a session a day old (rolling sessions), it
 * sends the renewed cookie, unless the route set the session cookie itself (sign-in, password change, sign-out).
 */
export function readSession(auth: HubAuth) {
	return createMiddleware<HubEnv>(async (c, next) => {
		const { headers, response } = await auth.api.getSession({ headers: c.req.raw.headers, returnHeaders: true });
		c.set("signedIn", response);
		await next();
		if (c.res.headers.has("set-cookie")) return;
		for (const cookie of headers.getSetCookie()) c.res.headers.append("set-cookie", cookie);
	});
}

/** Route middleware: answers 401 without a session, so the handler's `c.var.signedIn` is never null. */
export const requireSignedIn = createMiddleware<{ Variables: { signedIn: SignedIn } }>(async (c, next) => {
	if (!c.get("signedIn")) return fail(c, hubErrors.unauthenticated, "Sign in first.");
	await next();
});
