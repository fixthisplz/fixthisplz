import { getConnInfo } from "@hono/node-server/conninfo";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { APIError } from "better-auth";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { signInAnswerSchema } from "../../shared/account.js";
import type { LinkKind } from "../../shared/email-links.js";
import { hubErrors } from "../../shared/errors.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { userIdByEmail } from "../auth/accounts.js";
import { BREACHED_PASSWORD_MESSAGE, passwordBreached } from "../auth/breached-passwords.js";
import { freshLink, linkAddressKey } from "../auth/email-links.js";
import { user } from "../db/schema/index.js";
import { clientAddress } from "../http/client-address.js";
import type { HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { SESSION_ONLY, sessionOnly } from "../http/key-rules.js";
import { PUBLIC } from "../http/openapi.js";
import { addressBucket } from "../ingest/rate-limit.js";
import { enqueue } from "../jobs/queue.js";
import { readDeliverySettings } from "../settings.js";
import { describeMe, passwordSchema } from "./me.js";

const emailBody = {
	body: {
		content: { "application/json": { schema: z.object({ email: z.email().toLowerCase() }) } },
		required: true,
	},
};
const tokenField = z.string().min(1).max(200);

const askResponses = {
	202: { description: "Always the same answer, whether an account uses the address or not" },
	400: errorResponse("Not an e-mail (`hub_invalid_request`)"),
	403: errorResponse("Not sent from the hub's pages (`hub_origin_refused`)"),
	409: errorResponse("E-mail delivery is off (`hub_email_disabled`)"),
	429: errorResponse("More than 10 requests from this client address in 15 minutes (`hub_rate_limited`)"),
};
const askDescription =
	"Queues the e-mail only when an account uses the address, at most 3 per address in 15 minutes, once the answer is sent; the answer never tells, by its content or its time.";
const linkInvalid = errorResponse("An expired, used or unknown link (`hub_link_invalid`)");

const getOptions = createRoute({
	method: "get",
	...PUBLIC,
	...SESSION_ONLY,
	path: "/api/v1/sign-in/options",
	middleware: [sessionOnly] as const,
	tags: ["Session"],
	summary: "What the sign-in page offers: the e-mailed links while e-mail is on",
	responses: {
		200: {
			description: "Never cached",
			content: { "application/json": { schema: z.object({ emailLinks: z.boolean() }) } },
		},
	},
});

const askReset = createRoute({
	method: "post",
	...PUBLIC,
	...SESSION_ONLY,
	path: "/api/v1/password/forgot",
	middleware: [sessionOnly] as const,
	tags: ["Session"],
	summary: "E-mail a link to choose a new password",
	description: askDescription,
	request: emailBody,
	responses: askResponses,
});

const askSignInLink = createRoute({
	method: "post",
	...PUBLIC,
	...SESSION_ONLY,
	path: "/api/v1/sign-in/link",
	middleware: [sessionOnly] as const,
	tags: ["Session"],
	summary: "E-mail a link to sign in without the password",
	description: askDescription,
	request: emailBody,
	responses: askResponses,
});

const resetPassword = createRoute({
	method: "post",
	...PUBLIC,
	...SESSION_ONLY,
	path: "/api/v1/password/reset",
	middleware: [sessionOnly] as const,
	tags: ["Session"],
	summary: "Choose a new password with an e-mailed link",
	description: "Every session of the account ends; with e-mail on, its owner is told.",
	request: {
		body: {
			content: { "application/json": { schema: z.object({ token: tokenField, password: passwordSchema }) } },
			required: true,
		},
	},
	responses: {
		204: { description: "The password changed" },
		400: errorResponse(
			"Invalid body (`hub_invalid_request`), an expired, used or unknown link (`hub_link_invalid`), or a password on the breached-password list while its check is on (`hub_password_breached`)",
		),
		403: errorResponse("Not sent from the hub's pages (`hub_origin_refused`)"),
	},
});

const verifySignInLink = createRoute({
	method: "post",
	...PUBLIC,
	...SESSION_ONLY,
	path: "/api/v1/sign-in/link/verify",
	middleware: [sessionOnly] as const,
	tags: ["Session"],
	summary: "Sign in with an e-mailed link",
	description:
		"Sets the session cookie and answers the user with their CSRF token, as a sign-in does; for an account with two-factor, `{ twoFactor: true }` and the challenge cookie (`POST /sign-in/two-factor` next).",
	request: {
		body: { content: { "application/json": { schema: z.object({ token: tokenField }) } }, required: true },
	},
	responses: {
		200: {
			description: "Signed in, or the code is next",
			content: { "application/json": { schema: signInAnswerSchema } },
		},
		400: linkInvalid,
		403: errorResponse("Not sent from the hub's pages (`hub_origin_refused`)"),
	},
});

/**
 * The e-mailed links of spec §6.2: asking for a password reset or a sign-in link, then using one. The links' pages
 * post their token only when their button is clicked; a link works once, for the lifetime set now.
 */
export function authLinkRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, auth, mailers, config, linkLimits, queue, later } = deps;
	const linkMinutes = () => readDeliverySettings(db).authLinkMinutes;
	const refuseLink = (c: Context<HubEnv>) => fail(c, hubErrors.linkInvalid, "This link expired or was already used.");

	app.openapi(getOptions, (c) => {
		c.header("cache-control", "no-store");
		return c.json({ emailLinks: mailers.current() !== undefined }, 200);
	});

	// Refused while e-mail is off or when the client asked too often; otherwise Better Auth issues the link for an
	// existing account only (`sendLink` then queues its e-mail), and the answer is the same either way.
	const ask = (c: Context<HubEnv>, kind: LinkKind, email: string) => {
		if (!mailers.current()) return fail(c, hubErrors.emailDisabled, "E-mail delivery is off.");
		const address = clientAddress({
			forwardedFor: c.req.header("x-forwarded-for"),
			socketAddress: getConnInfo(c).remote.address ?? "unknown",
			trustProxy: config.trustProxy,
		});
		if (!linkLimits.perClient.take(addressBucket(address))) {
			return fail(c, hubErrors.rateLimited, "Too many requests. Try again in 15 minutes.");
		}
		// Issued once the answer is sent, so a known address answers as fast as an unknown one.
		const headers = c.req.raw.headers;
		later.run(async () => {
			if (!userIdByEmail(db, email) || !linkLimits.perEmail.take(linkAddressKey(email))) return;
			if (kind === "passwordReset") await auth.api.requestPasswordReset({ body: { email } });
			else await auth.api.signInMagicLink({ body: { email }, headers });
		});
		return c.body(null, 202);
	};

	app.openapi(askReset, (c) => ask(c, "passwordReset", c.req.valid("json").email));
	app.openapi(askSignInLink, (c) => ask(c, "signInLink", c.req.valid("json").email));

	app.openapi(resetPassword, async (c) => {
		const { token, password } = c.req.valid("json");
		const userId = await freshLink(auth, "passwordReset", token, linkMinutes());
		if (!userId) return refuseLink(c);
		// After the link, so an unusable one never reaches the outside service; the link still works for another try.
		if (await passwordBreached(deps, password)) return fail(c, hubErrors.passwordBreached, BREACHED_PASSWORD_MESSAGE);
		try {
			await auth.api.resetPassword({ body: { token, newPassword: password } });
		} catch (error) {
			if (!(error instanceof APIError) || error.statusCode !== 400) throw error;
			return refuseLink(c);
		}
		const emailOn = mailers.current() !== undefined;
		db.transaction((tx) => {
			recordAudit(tx, { actor: userId, action: "password_reset" });
			if (emailOn) enqueue(tx, { kind: "email.send", payload: { template: "passwordChanged", userId } });
		});
		if (emailOn) queue.poke();
		return c.body(null, 204);
	});

	app.openapi(verifySignInLink, async (c) => {
		const { token } = c.req.valid("json");
		const record = await freshLink(auth, "signInLink", token, linkMinutes());
		if (!record) return refuseLink(c);
		// The link proves the address. Better Auth would otherwise treat the account as unproven and delete its
		// password; here accounts only come from the setup and from invitations, so there is nothing to revoke.
		const { email } = JSON.parse(record) as { email: string };
		db.update(user).set({ emailVerified: true }).where(eq(user.email, email)).run();
		try {
			const { headers, response } = await auth.api.magicLinkVerify({
				query: { token },
				headers: c.req.raw.headers,
				returnHeaders: true,
			});
			for (const cookie of headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
			// The hub's hook turned the session into a challenge (`createAuth()`); the code is next.
			if ("twoFactorRedirect" in response) return c.json({ twoFactor: true as const }, 200);
			recordAudit(db, { actor: response.user.id, action: "sign_in_link_used" });
			return c.json(describeMe(deps, response.user.id, response.token, c.req.header("accept-language")), 200);
		} catch (error) {
			// Better Auth answers a refused link with a redirect to its error page.
			if (!(error instanceof APIError)) throw error;
			return refuseLink(c);
		}
	});
}
