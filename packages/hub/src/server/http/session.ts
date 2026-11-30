import { getConnInfo } from "@hono/node-server/conninfo";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { hubErrors } from "../../shared/errors.js";
import { findApiKey, type KeyLimits, touchLastUsed } from "../api-keys.js";
import type { HubAuth } from "../auth/auth.js";
import type { HubDatabase } from "../db/database.js";
import { user } from "../db/schema/index.js";
import { addressBucket } from "../ingest/rate-limit.js";
import { clientAddress } from "./client-address.js";
import type { Caller, CallerSession, HubEnv } from "./env.js";
import { fail } from "./errors.js";
import { setVia } from "./request-context.js";

/** What `readCaller()` reads a caller with. */
export interface CallerDeps {
	auth: HubAuth;
	db: HubDatabase;
	keyLimits: KeyLimits;
	trustProxy: boolean;
}

// An API key's scheme. Other `Authorization` headers (HTTP Basic of a fencing proxy, a proxy's own bearer token) are
// not the hub's and leave the session cookie to decide.
const KEY_SCHEME = "Bearer sk_";
const BEARER_KEY = /^Bearer (sk_[A-Za-z0-9_-]+)$/;

/**
 * Reads who sends the request into `c.var.caller` (spec §6.5, §7.2). With an `Authorization: Bearer sk_…` header only
 * the API key decides, cookies ignored: a wrong, expired or revoked key is `401 hub_unauthenticated`, counted against the client
 * address (`429 hub_rate_limited` once it sent too many), and a key past its requests a minute is `429`; a valid key
 * names itself in the request's audit (`via`) and has its last use written. Otherwise the session cookie decides; when
 * Better Auth renews a session a day old (rolling sessions), it sends the renewed cookie, unless the route set the
 * session cookie itself (sign-in, password change, sign-out).
 */
export function readCaller({ auth, db, keyLimits, trustProxy }: CallerDeps) {
	return createMiddleware<HubEnv>(async (c, next) => {
		const authorization = c.req.header("authorization");
		if (authorization?.startsWith(KEY_SCHEME)) {
			const refusal = readKey(c, db, keyLimits, trustProxy, authorization);
			return refusal ?? next();
		}
		const { headers, response } = await auth.api.getSession({ headers: c.req.raw.headers, returnHeaders: true });
		c.set(
			"caller",
			response && {
				user: {
					id: response.user.id,
					name: response.user.name,
					email: response.user.email,
					role: response.user.role,
				},
				session: { id: response.session.id, token: response.session.token },
				key: null,
			},
		);
		await next();
		if (c.res.headers.has("set-cookie")) return;
		for (const cookie of headers.getSetCookie()) c.res.headers.append("set-cookie", cookie);
	});
}

// Sets the caller of a keyed request, or answers its refusal.
function readKey(c: Context<HubEnv>, db: HubDatabase, limits: KeyLimits, trustProxy: boolean, authorization: string) {
	const address = addressBucket(
		clientAddress({
			forwardedFor: c.req.header("x-forwarded-for"),
			socketAddress: getConnInfo(c).remote.address ?? "unknown",
			trustProxy,
		}),
	);
	if (limits.invalidPerAddress.isFull(address)) {
		return fail(c, hubErrors.rateLimited, "Too many invalid API keys from this address. Try again later.");
	}
	const secret = BEARER_KEY.exec(authorization)?.[1];
	const key = secret === undefined ? undefined : findApiKey(db, secret);
	const owner =
		key &&
		db.select({ name: user.name, email: user.email, role: user.role }).from(user).where(eq(user.id, key.userId)).get();
	if (!key || !owner) {
		limits.invalidPerAddress.take(address);
		return fail(c, hubErrors.unauthenticated, "Send a valid API key as Authorization: Bearer sk_….");
	}
	if (!limits.perKey.take(String(key.id))) {
		return fail(c, hubErrors.rateLimited, "Too many requests with this API key. Try again in a minute.");
	}
	touchLastUsed(db, key.id);
	setVia({ key: key.name, prefix: key.prefix });
	c.set("caller", {
		user: { id: key.userId, ...owner },
		session: null,
		key: { id: key.id, name: key.name, prefix: key.prefix, readOnly: key.readOnly },
	});
	return undefined;
}

/** Route middleware: answers 401 without a caller, so the handler's `c.var.caller` is never null. */
export const requireSignedIn = createMiddleware<{ Variables: { caller: Caller } }>(async (c, next) => {
	if (!c.get("caller")) return fail(c, hubErrors.unauthenticated, "Sign in first.");
	await next();
});

/** The caller's session, on a session-only route (`sessionOnly`), which a key never reaches. */
export function sessionOf(caller: Caller): CallerSession {
	if (!caller.session) throw new Error("This route needs a session");
	return caller.session;
}
