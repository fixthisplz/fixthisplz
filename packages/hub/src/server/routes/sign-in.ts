import { getConnInfo } from "@hono/node-server/conninfo";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { APIError } from "better-auth";
import { meSchema } from "../../shared/account.js";
import { hubErrors } from "../../shared/errors.js";
import { MAX_PASSWORD_LENGTH } from "../../shared/passwords.js";
import type { RouteDeps } from "../app.js";
import { clientAddress } from "../http/client-address.js";
import type { HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import { describeMe } from "./me.js";

const signIn = createRoute({
	method: "post",
	path: "/api/v1/sign-in",
	tags: ["Session"],
	summary: "Sign in with e-mail and password",
	description:
		"Sets the session cookie and answers the user with their CSRF token. Five failures within 15 minutes, per client address or per account, lock sign-ins for 15 minutes.",
	request: {
		body: {
			content: {
				"application/json": {
					schema: z.object({ email: z.email().toLowerCase(), password: z.string().min(1).max(MAX_PASSWORD_LENGTH) }),
				},
			},
			required: true,
		},
	},
	responses: {
		200: { description: "Signed in", content: { "application/json": { schema: meSchema } } },
		400: errorResponse("Invalid body (`hub_invalid_request`)"),
		401: errorResponse("Wrong e-mail or password (`hub_sign_in_failed`)"),
		403: errorResponse("Not sent from the hub's pages (`hub_origin_refused`)"),
		429: errorResponse("Too many failures from this address or for this account (`hub_sign_in_locked`)"),
	},
});

const signOut = createRoute({
	method: "post",
	path: "/api/v1/sign-out",
	tags: ["Session"],
	summary: "End this browser's session",
	middleware: [requireSignedIn] as const,
	responses: {
		204: { description: "Signed out; the cookie is cleared" },
		401: errorResponse("Not signed in (`hub_unauthenticated`)"),
		403: errorResponse("Write refused: wrong `Origin` or CSRF token (`hub_origin_refused`, `hub_csrf_invalid`)"),
	},
});

/** Sign-in with the lockout of spec §6.2, and sign-out. */
export function signInRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { auth, lockout, log, config } = deps;
	const checkPassword = (email: string, password: string, headers: Headers) =>
		auth.api.signInEmail({ body: { email, password }, headers, returnHeaders: true });

	app.openapi(signIn, async (c) => {
		const { email, password } = c.req.valid("json");
		const address = clientAddress({
			forwardedFor: c.req.header("x-forwarded-for"),
			socketAddress: getConnInfo(c).remote.address ?? "unknown",
			trustProxy: config.trustProxy,
		});
		const attempt = { address, email };
		// The address stays out of the log: addresses are kept in memory only (spec §11).
		const logFailure = (reason: "invalid_credentials" | "locked") =>
			log({ level: "warn", message: "sign-in failed", email, reason });

		// Counted before the password check, so simultaneous attempts cannot get past the limit.
		if (!lockout.begin(attempt)) {
			logFailure("locked");
			return fail(c, hubErrors.signInLocked, "Too many failed sign-ins. Try again in 15 minutes.");
		}
		let signedIn: Awaited<ReturnType<typeof checkPassword>>;
		try {
			signedIn = await checkPassword(email, password, c.req.raw.headers);
		} catch (error) {
			if (!(error instanceof APIError) || error.statusCode !== 401) {
				lockout.release(attempt);
				throw error;
			}
			lockout.recordFailure(attempt);
			logFailure("invalid_credentials");
			return fail(c, hubErrors.signInFailed, "Wrong e-mail or password.");
		}
		lockout.recordSuccess(attempt);
		for (const cookie of signedIn.headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
		return c.json(describeMe(deps, signedIn.response.user.id, signedIn.response.token), 200);
	});

	app.openapi(signOut, async (c) => {
		const { headers } = await auth.api.signOut({ headers: c.req.raw.headers, returnHeaders: true });
		for (const cookie of headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
		return c.body(null, 204);
	});
}
