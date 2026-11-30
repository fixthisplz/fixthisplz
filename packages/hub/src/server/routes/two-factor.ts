import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { APIError } from "better-auth";
import { and, eq, ne } from "drizzle-orm";
import type { Context } from "hono";
import { meSchema } from "../../shared/account.js";
import { hubErrors } from "../../shared/errors.js";
import { MAX_PASSWORD_LENGTH } from "../../shared/passwords.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { twoFactorSealer, twoFactorState } from "../auth/two-factor.js";
import { session, twoFactor, user } from "../db/schema/index.js";
import type { HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { SESSION_ONLY, sessionOnly } from "../http/key-rules.js";
import { PUBLIC } from "../http/openapi.js";
import { requireSignedIn, sessionOf } from "../http/session.js";
import { enqueue } from "../jobs/queue.js";
import { hubName, readSecuritySettings } from "../settings.js";
import { describeMe } from "./me.js";

const tags = ["Two-factor"];
const passwordBody = {
	body: {
		content: {
			"application/json": {
				schema: z
					.object({ password: z.string().min(1).max(MAX_PASSWORD_LENGTH) })
					.meta({ example: { password: "correct horse battery" } }),
			},
		},
		required: true,
	},
};
const codeField = z.string().trim().min(1).max(20);
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const refusedWrite = errorResponse(
	"Write refused: wrong `Origin` or CSRF token (`hub_origin_refused`, `hub_csrf_invalid`), or an API key (`hub_key_not_allowed`)",
);
const wrongPassword = errorResponse(
	"Wrong password (`hub_password_invalid`), or an invalid body (`hub_invalid_request`)",
);
const stateSchema = z.object({
	enabled: z.boolean(),
	required: z.boolean().describe("The hub requires two-factor of admins and this person is one without it"),
	recoveryCodesLeft: z.number().int().nullable().describe("Null while two-factor is off"),
});
const codesSchema = z.array(z.string()).describe("Shown this once; each works once");

const getState = createRoute({
	method: "get",
	...SESSION_ONLY,
	path: "/api/v1/me/two-factor",
	tags,
	summary: "Whether one uses two-factor, whether the hub requires it of one, and the recovery codes left",
	middleware: [requireSignedIn, sessionOnly] as const,
	responses: {
		200: { description: "One's two-factor", content: { "application/json": { schema: stateSchema } } },
		401: signedOut,
		403: refusedWrite,
	},
});

const setup = createRoute({
	method: "post",
	...SESSION_ONLY,
	path: "/api/v1/me/two-factor/setup",
	tags,
	summary: "Start turning two-factor on: the secret for an authenticator app",
	description:
		"Answers the `otpauth://` URI (issuer: the hub's name; account: one's e-mail) and its base32 secret to type. Two-factor is on once `POST /me/two-factor/confirm` gets a right code.",
	middleware: [requireSignedIn, sessionOnly] as const,
	request: passwordBody,
	responses: {
		200: {
			description: "The secret",
			content: { "application/json": { schema: z.object({ totpUri: z.string(), secret: z.string() }) } },
		},
		400: errorResponse("Wrong password (`hub_password_invalid`), or two-factor already on (`hub_invalid_request`)"),
		401: signedOut,
		403: refusedWrite,
	},
});

const confirm = createRoute({
	method: "post",
	...SESSION_ONLY,
	path: "/api/v1/me/two-factor/confirm",
	tags,
	summary: "Turn two-factor on with a code from the app; every other session ends",
	description: "Answers this browser's new session (its CSRF token changes) and the recovery codes.",
	middleware: [requireSignedIn, sessionOnly] as const,
	request: {
		body: {
			content: { "application/json": { schema: z.object({ code: codeField }).meta({ example: { code: "123456" } }) } },
			required: true,
		},
	},
	responses: {
		200: {
			description: "Two-factor is on",
			content: { "application/json": { schema: z.object({ me: meSchema, recoveryCodes: codesSchema }) } },
		},
		400: errorResponse(
			"A wrong code (`hub_two_factor_invalid`), or no setup started or two-factor already on (`hub_invalid_request`)",
		),
		401: signedOut,
		403: refusedWrite,
	},
});

const disable = createRoute({
	method: "post",
	...SESSION_ONLY,
	path: "/api/v1/me/two-factor/disable",
	tags,
	summary: "Turn two-factor off; every other session ends",
	description: "With e-mail on, the person is told by e-mail.",
	middleware: [requireSignedIn, sessionOnly] as const,
	request: passwordBody,
	responses: {
		200: { description: "Two-factor is off", content: { "application/json": { schema: meSchema } } },
		400: wrongPassword,
		401: signedOut,
		403: refusedWrite,
		409: errorResponse("The hub requires two-factor of admins (`hub_two_factor_required`)"),
	},
});

const regenerate = createRoute({
	method: "post",
	...SESSION_ONLY,
	path: "/api/v1/me/two-factor/recovery-codes",
	tags,
	summary: "Make a new set of recovery codes; the old ones stop working",
	middleware: [requireSignedIn, sessionOnly] as const,
	request: passwordBody,
	responses: {
		200: {
			description: "The new set, as many as Settings → Security says",
			content: { "application/json": { schema: z.object({ recoveryCodes: codesSchema }) } },
		},
		400: errorResponse("Wrong password (`hub_password_invalid`), or two-factor off (`hub_invalid_request`)"),
		401: signedOut,
		403: refusedWrite,
	},
});

const secondStep = createRoute({
	method: "post",
	...PUBLIC,
	...SESSION_ONLY,
	path: "/api/v1/sign-in/two-factor",
	tags: ["Session"],
	summary: "Sign in, second step: a code from the app or a recovery code",
	description:
		"Sent with the challenge cookie `POST /sign-in` or `POST /sign-in/link/verify` set when they answered `{ twoFactor: true }`. A recovery code works once; the answer then says how many are left. Wrong codes, per account and across challenges, lock this step (Settings → Security).",
	middleware: [sessionOnly] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: z
						.union([z.object({ code: codeField }), z.object({ recoveryCode: codeField })])
						.meta({ example: { code: "123456" } }),
				},
			},
			required: true,
		},
	},
	responses: {
		200: {
			description: "Signed in",
			content: {
				"application/json": {
					schema: meSchema.extend({
						recoveryCodesLeft: z.number().int().optional().describe("After a recovery code only"),
					}),
				},
			},
		},
		400: errorResponse("Invalid body (`hub_invalid_request`)"),
		401: errorResponse("A wrong code, or no challenge still running (`hub_two_factor_invalid`)"),
		403: errorResponse("Not sent from the hub's pages (`hub_origin_refused`)"),
		429: errorResponse(
			"Too many wrong codes for this account (`hub_sign_in_locked`); `Retry-After` gives the seconds left",
		),
	},
});

// The cookies Better Auth's second step reads, without a session cookie that would make it a check of that session.
const CHALLENGE_COOKIES = /(^|\.)(two_factor|dont_remember)=/;
function challengeHeaders(headers: Headers): Headers {
	const cookies = (headers.get("cookie") ?? "")
		.split(";")
		.map((cookie) => cookie.trim())
		.filter((cookie) => CHALLENGE_COOKIES.test(cookie));
	const kept = new Headers(headers);
	kept.set("cookie", cookies.join("; "));
	return kept;
}

// A recovery code as it was given (`abcde-12345`), however it was typed.
const normalisedCode = (code: string) => code.toLowerCase().replace(/^([a-z0-9]{5})-?([a-z0-9]{5})$/, "$1-$2");

const codeOf = (error: APIError) => (error.body as { code?: string } | undefined)?.code;

/**
 * Two-factor (spec §6.2, §7.2): one's own setup, confirmation, recovery codes and turning off, and the second step of
 * signing in, around Better Auth's plugin.
 */
export function twoFactorRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, auth, mailers, queue } = deps;
	const sealer = twoFactorSealer(deps.config);
	const passwordWrong = (c: Context) => fail(c, hubErrors.passwordInvalid, "The password is wrong.");
	const lockedUntil = (userId: string) =>
		db.select({ until: twoFactor.lockedUntil }).from(twoFactor).where(eq(twoFactor.userId, userId)).get()?.until;
	const isLocked = (userId: string) => (lockedUntil(userId)?.getTime() ?? 0) > Date.now();

	app.openapi(getState, (c) => c.json(twoFactorState(db, sealer, c.var.caller.user.id), 200));

	app.openapi(setup, async (c) => {
		const { password } = c.req.valid("json");
		try {
			const enabled = await auth.api.enableTwoFactor({
				body: { password, issuer: hubName(db) },
				headers: c.req.raw.headers,
			});
			if (enabled.method !== "totp") throw new Error("Better Auth answered no TOTP URI");
			const { totpURI } = enabled;
			return c.json({ totpUri: totpURI, secret: new URL(totpURI).searchParams.get("secret") ?? "" }, 200);
		} catch (error) {
			if (!(error instanceof APIError) || error.statusCode !== 400) throw error;
			if (codeOf(error) === "INVALID_PASSWORD") return passwordWrong(c);
			return fail(c, hubErrors.invalidRequest, "Two-factor is already on.");
		}
	});

	app.openapi(confirm, async (c) => {
		const me = c.var.caller.user;
		if (twoFactorState(db, sealer, me.id).enabled)
			return fail(c, hubErrors.invalidRequest, "Two-factor is already on.");
		const answer = await auth.api
			.verifyTOTP({ body: { code: c.req.valid("json").code }, headers: c.req.raw.headers, returnHeaders: true })
			.catch((error: unknown) => (error instanceof APIError ? error : Promise.reject(error)));
		if (answer instanceof APIError) {
			if (codeOf(answer) === "INVALID_CODE")
				return fail(c, hubErrors.twoFactorCodeInvalid, "This code is wrong. Type the code the app shows now.");
			return fail(c, hubErrors.invalidRequest, "Start the setup first.");
		}
		// Better Auth replaced this browser's session but answers the old token: the new one is in its cookie.
		const setCookies = answer.headers.getSetCookie();
		const cookie = setCookies.map((line) => line.split(";")[0]).join("; ");
		const renewed = await auth.api.getSession({ headers: new Headers({ cookie }) });
		if (!renewed) throw new Error("Better Auth set no new session");
		const token = renewed.session.token;
		// Every other session ends too (spec §6.2).
		db.transaction((tx) => {
			tx.delete(session)
				.where(and(eq(session.userId, me.id), ne(session.token, token)))
				.run();
			recordAudit(tx, { actor: me.id, action: "two_factor.enabled" });
		});
		const { backupCodes } = await auth.api.viewBackupCodes({ body: { userId: me.id } });
		for (const line of setCookies) c.header("set-cookie", line, { append: true });
		const described = describeMe(deps, me.id, token, c.req.header("accept-language"));
		return c.json({ me: described, recoveryCodes: backupCodes }, 200);
	});

	app.openapi(disable, async (c) => {
		const me = c.var.caller.user;
		const current = sessionOf(c.var.caller);
		if (me.role === "admin" && readSecuritySettings(db).requireTwoFactorForAdmins) {
			return fail(c, hubErrors.twoFactorRequiredChange, "The hub requires two-factor of admins.");
		}
		try {
			await auth.api.verifyPassword({ body: { password: c.req.valid("json").password }, headers: c.req.raw.headers });
		} catch (error) {
			if (!(error instanceof APIError) || error.statusCode !== 400) throw error;
			return passwordWrong(c);
		}
		const emailOn = mailers.current() !== undefined;
		db.transaction((tx) => {
			tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, me.id)).run();
			tx.delete(twoFactor).where(eq(twoFactor.userId, me.id)).run();
			tx.delete(session)
				.where(and(eq(session.userId, me.id), ne(session.id, current.id)))
				.run();
			recordAudit(tx, { actor: me.id, action: "two_factor.disabled" });
			if (emailOn) {
				enqueue(tx, { kind: "email.send", payload: { template: "twoFactorDisabled", userId: me.id, by: "self" } });
			}
		});
		if (emailOn) queue.poke();
		return c.json(describeMe(deps, me.id, current.token, c.req.header("accept-language")), 200);
	});

	app.openapi(regenerate, async (c) => {
		const me = c.var.caller.user;
		try {
			const { backupCodes } = await auth.api.generateBackupCodes({
				body: { password: c.req.valid("json").password },
				headers: c.req.raw.headers,
			});
			recordAudit(db, { actor: me.id, action: "two_factor.recovery_codes_regenerated" });
			return c.json({ recoveryCodes: backupCodes }, 200);
		} catch (error) {
			if (!(error instanceof APIError) || error.statusCode !== 400) throw error;
			if (codeOf(error) === "INVALID_PASSWORD") return passwordWrong(c);
			return fail(c, hubErrors.invalidRequest, "Two-factor is off.");
		}
	});

	app.openapi(secondStep, async (c) => {
		const body = c.req.valid("json");
		const headers = challengeHeaders(c.req.raw.headers);
		const refused = () => fail(c, hubErrors.twoFactorInvalid, "This code is wrong, or the sign-in expired.");
		const userId = (await auth.api.twoFactorChallenge({ headers })).userId ?? null;
		if (!userId) return refused();
		const wasLocked = isLocked(userId);
		try {
			const answer =
				"code" in body
					? await auth.api.verifyTOTP({ body: { code: body.code }, headers, returnHeaders: true })
					: await auth.api.verifyBackupCode({
							body: { code: normalisedCode(body.recoveryCode) },
							headers,
							returnHeaders: true,
						});
			for (const cookie of answer.headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
			const left = "recoveryCode" in body ? twoFactorState(db, sealer, userId).recoveryCodesLeft : null;
			db.transaction((tx) => {
				recordAudit(tx, { actor: userId, action: "sign_in" });
				if (left !== null) recordAudit(tx, { actor: userId, action: "two_factor.recovery_code_used", data: { left } });
			});
			const me = describeMe(deps, userId, answer.response.token ?? null, c.req.header("accept-language"));
			return c.json(left === null ? me : { ...me, recoveryCodesLeft: left }, 200);
		} catch (error) {
			if (!(error instanceof APIError)) throw error;
			if (error.statusCode === 429) {
				const seconds = Math.max(1, Math.ceil(((lockedUntil(userId)?.getTime() ?? 0) - Date.now()) / 1000));
				c.header("Retry-After", String(seconds));
				const minutes = Math.ceil(seconds / 60);
				return fail(c, hubErrors.signInLocked, `Too many wrong codes. Try again in ${minutes} minutes.`);
			}
			const code = codeOf(error);
			if (code === "INVALID_CODE" || code === "INVALID_BACKUP_CODE") {
				db.transaction((tx) => {
					recordAudit(tx, { actor: userId, action: "two_factor_failed" });
					if (!wasLocked && isLocked(userId)) recordAudit(tx, { actor: userId, action: "two_factor_locked" });
				});
			}
			return refused();
		}
	});
}
