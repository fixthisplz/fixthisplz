import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { APIError } from "better-auth";
import { and, asc, eq, gt } from "drizzle-orm";
import {
	languageSchema,
	type Me,
	meSchema,
	preferencesPatchSchema,
	preferencesSchema,
	sessionInfoSchema,
} from "../../shared/account.js";
import { hubErrors } from "../../shared/errors.js";
import { notificationPrefsSchema, notificationPrefsUpdateSchema } from "../../shared/notifications.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../shared/passwords.js";
import { TIP_IDS } from "../../shared/tips.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { BREACHED_PASSWORD_MESSAGE, passwordBreached } from "../auth/breached-passwords.js";
import { requiresTwoFactor } from "../auth/two-factor.js";
import { session, user } from "../db/schema/index.js";
import { actorOf } from "../http/actor.js";
import { csrfTokenFor } from "../http/browser-writes.js";
import type { Caller, HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { SESSION_ONLY, sessionOnly } from "../http/key-rules.js";
import { requireSignedIn, sessionOf } from "../http/session.js";
import { enqueue } from "../jobs/queue.js";
import { readNotificationPrefs, replaceNotificationPrefs } from "../notification-prefs.js";
import { changeLanguage, changePreferences, languageFor, readLanguageChoice, readPreferences } from "../preferences.js";
import { readGeneralSettings } from "../settings.js";
import { dismissTip, readTips, showTipsAgain } from "../tips.js";

/**
 * The `Me` answer for a user and the session they use now (none with an API key: no CSRF token), with their language
 * (for the browser's `Accept-Language`), the hub's name and the bell's refresh interval.
 */
export function describeMe(
	{ db, csrfKey }: RouteDeps,
	userId: string,
	sessionToken: string | null,
	acceptLanguage: string | undefined,
): Me {
	const row = db
		.select({ id: user.id, name: user.name, email: user.email, role: user.role, twoFactor: user.twoFactorEnabled })
		.from(user)
		.where(eq(user.id, userId))
		.get();
	if (!row) throw new Error("The session's user does not exist");
	const { hubName, notificationRefreshSeconds } = readGeneralSettings(db);
	const { twoFactor, ...person } = row;
	return {
		user: {
			...person,
			language: languageFor(db, userId, acceptLanguage),
			languageChoice: readLanguageChoice(db, userId),
		},
		csrfToken: sessionToken === null ? null : csrfTokenFor(csrfKey, sessionToken),
		hub: { name: hubName, notificationRefreshSeconds },
		twoFactor: { enabled: twoFactor, required: requiresTwoFactor(db, userId) },
		tips: { enabled: readTips(db, userId).enabled },
	};
}

/** A password field, with Better Auth's bounds. */
export const passwordSchema = z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH);

/** A person's display name. */
export const nameSchema = z.string().trim().min(1).max(100);

const mePatchSchema = z
	.object({ name: nameSchema, language: languageSchema.nullable() })
	.partial()
	.refine((patch) => Object.keys(patch).length > 0, { message: "Change the name or the language" });

const meResponse = { description: "The signed-in user", content: { "application/json": { schema: meSchema } } };
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const refusedWrite = errorResponse(
	"Write refused: wrong `Origin` or CSRF token (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const invalid = errorResponse("Invalid body (`hub_invalid_request`)");

const getMe = createRoute({
	method: "get",
	path: "/api/v1/me",
	tags: ["Me"],
	summary: "The signed-in user, their role, and the CSRF token for writes",
	middleware: [requireSignedIn] as const,
	responses: { 200: meResponse, 401: signedOut },
});

const patchMe = createRoute({
	method: "patch",
	path: "/api/v1/me",
	tags: ["Me"],
	summary: "Change one's own name or language",
	description: "`language`: `en`, `fr`, or `null` for automatic (the browser's language, then the hub's default).",
	middleware: [requireSignedIn] as const,
	request: { body: { content: { "application/json": { schema: mePatchSchema } }, required: true } },
	responses: { 200: meResponse, 400: invalid, 401: signedOut, 403: refusedWrite },
});

const preferencesResponse = {
	description: "Every option of the signed-in user, stored or default",
	content: { "application/json": { schema: preferencesSchema } },
};

const getPreferences = createRoute({
	method: "get",
	path: "/api/v1/me/preferences",
	tags: ["Me"],
	summary: "One's dashboard options, each with its stored value or its default",
	middleware: [requireSignedIn] as const,
	responses: { 200: preferencesResponse, 401: signedOut },
});

const patchPreferences = createRoute({
	method: "patch",
	path: "/api/v1/me/preferences",
	tags: ["Me"],
	summary: "Change some of one's dashboard options; the others are kept",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: preferencesPatchSchema.meta({ example: { closeReportOnClickOutside: true } }),
				},
			},
			required: true,
		},
	},
	responses: { 200: preferencesResponse, 400: invalid, 401: signedOut, 403: refusedWrite },
});

const notificationsResponse = {
	description: "One's choices in the hub and by e-mail, and whether e-mails are on",
	content: { "application/json": { schema: notificationPrefsSchema } },
};

const getNotifications = createRoute({
	method: "get",
	path: "/api/v1/me/notifications",
	tags: ["Me"],
	summary:
		"What one is told of, in the hub and by e-mail: new reports, assigned reports, mentions, status changes of one's reports",
	description:
		"Lists the projects whose reports one reads with their own choice for new reports; `hub` or `email` null follows the hub-wide choice.",
	middleware: [requireSignedIn] as const,
	responses: { 200: notificationsResponse, 401: signedOut },
});

const putNotifications = createRoute({
	method: "put",
	path: "/api/v1/me/notifications",
	tags: ["Me"],
	summary: "Replace one's notification choices",
	description: "Projects left out, or given `null` on a channel, follow the hub-wide choice for new reports there.",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: notificationPrefsUpdateSchema.meta({
						example: {
							choices: {
								newReports: { hub: true, email: false },
								assigned: { hub: true, email: true },
								mentioned: { hub: true, email: true },
								statusChanged: { hub: true, email: false },
							},
							projects: [{ projectId: 3, hub: null, email: true }],
						},
					}),
				},
			},
			required: true,
		},
	},
	responses: {
		200: notificationsResponse,
		400: errorResponse(
			"Invalid body, or a project whose reports one does not read, whether it exists or not (`hub_invalid_request`)",
		),
		401: signedOut,
		403: refusedWrite,
	},
});

const changePassword = createRoute({
	method: "post",
	...SESSION_ONLY,
	path: "/api/v1/me/password",
	tags: ["Me"],
	summary: "Change one's password; every other session ends",
	description:
		"Answers the new session of this browser, with its new CSRF token. With SMTP, the account's owner is told by e-mail.",
	middleware: [requireSignedIn, sessionOnly] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: z.object({
						currentPassword: z.string().min(1).max(MAX_PASSWORD_LENGTH),
						newPassword: passwordSchema,
					}),
				},
			},
			required: true,
		},
	},
	responses: {
		200: meResponse,
		400: errorResponse(
			"Invalid body (`hub_invalid_request`), wrong current password (`hub_password_invalid`), or a password on the breached-password list while its check is on (`hub_password_breached`)",
		),
		401: signedOut,
		403: refusedWrite,
	},
});

const listSessions = createRoute({
	method: "get",
	...SESSION_ONLY,
	path: "/api/v1/me/sessions",
	tags: ["Me"],
	summary: "One's sign-in sessions that have not expired",
	middleware: [requireSignedIn, sessionOnly] as const,
	responses: {
		200: {
			description: "The sessions, oldest first",
			content: { "application/json": { schema: z.object({ sessions: z.array(sessionInfoSchema) }) } },
		},
		401: signedOut,
	},
});

const revokeSession = createRoute({
	method: "delete",
	...SESSION_ONLY,
	path: "/api/v1/me/sessions/{id}",
	tags: ["Me"],
	summary: "End one of one's sessions",
	middleware: [requireSignedIn, sessionOnly] as const,
	request: { params: z.object({ id: z.string() }) },
	responses: {
		204: { description: "The session ended" },
		401: signedOut,
		403: refusedWrite,
		404: errorResponse("No such session of this user (`hub_not_found`)"),
	},
});

const tipsSchema = z.object({
	enabled: z.boolean().describe("The hub shows tips and one did not turn them off"),
	dismissed: z.array(z.enum(TIP_IDS)).describe("The tips one hid"),
});

const getTips = createRoute({
	method: "get",
	path: "/api/v1/me/tips",
	tags: ["Me"],
	summary: "Whether one sees the good-practice tips, and the ones one hid",
	middleware: [requireSignedIn] as const,
	responses: {
		200: { description: "One's tips", content: { "application/json": { schema: tipsSchema } } },
		401: signedOut,
	},
});

const dismissTipRoute = createRoute({
	method: "post",
	path: "/api/v1/me/tips/{id}/dismiss",
	tags: ["Me"],
	summary: "Hide one tip for oneself",
	middleware: [requireSignedIn] as const,
	request: { params: z.object({ id: z.string().meta({ example: "triage-first" }) }) },
	responses: {
		204: { description: "Hidden" },
		400: errorResponse("Not a tip (`hub_invalid_request`)"),
		401: signedOut,
		403: refusedWrite,
	},
});

const showTipsRoute = createRoute({
	method: "delete",
	path: "/api/v1/me/tips",
	tags: ["Me"],
	summary: "Show again every tip one hid",
	middleware: [requireSignedIn] as const,
	responses: { 204: { description: "Every tip shown again" }, 401: signedOut, 403: refusedWrite },
});

/**
 * The profile API (spec §6.3, §7.2): every user manages their own name, password, sessions, notification choices,
 * dashboard options and tips.
 */
export function meRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, auth, mailers, queue } = deps;

	app.openapi(getMe, (c) => {
		const { user: me, session: current } = c.var.caller;
		return c.json(describeMe(deps, me.id, current?.token ?? null, c.req.header("accept-language")), 200);
	});

	app.openapi(patchMe, (c) => {
		const { user: me, session: current } = c.var.caller;
		const { name, language } = c.req.valid("json");
		db.transaction((tx) => {
			if (name !== undefined) tx.update(user).set({ name }).where(eq(user.id, me.id)).run();
			if (language !== undefined) changeLanguage(tx, me.id, language);
		});
		return c.json(describeMe(deps, me.id, current?.token ?? null, c.req.header("accept-language")), 200);
	});

	app.openapi(getTips, (c) => c.json(readTips(db, c.var.caller.user.id), 200));

	app.openapi(dismissTipRoute, (c) => {
		const tip = TIP_IDS.find((id) => id === c.req.valid("param").id);
		if (!tip) return fail(c, hubErrors.invalidRequest, "No such tip.");
		dismissTip(db, c.var.caller.user.id, tip);
		return c.body(null, 204);
	});

	app.openapi(showTipsRoute, (c) => {
		showTipsAgain(db, c.var.caller.user.id);
		return c.body(null, 204);
	});

	app.openapi(getPreferences, (c) => c.json(readPreferences(db, c.var.caller.user.id), 200));

	app.openapi(patchPreferences, (c) => c.json(changePreferences(db, c.var.caller.user.id, c.req.valid("json")), 200));

	const notificationsOf = (caller: Caller) => ({
		emailEnabled: mailers.current() !== undefined,
		...readNotificationPrefs(db, actorOf(db, caller)),
	});

	app.openapi(getNotifications, (c) => c.json(notificationsOf(c.var.caller), 200));

	app.openapi(putNotifications, (c) => {
		const refused = replaceNotificationPrefs(db, actorOf(db, c.var.caller), c.req.valid("json"));
		if (refused)
			return fail(c, hubErrors.invalidRequest, "projects: one does not exist, or its reports are not yours to read.");
		return c.json(notificationsOf(c.var.caller), 200);
	});

	app.openapi(changePassword, async (c) => {
		const { currentPassword, newPassword } = c.req.valid("json");
		try {
			// The current password first, so a wrong one never reaches the outside service.
			await auth.api.verifyPassword({ body: { password: currentPassword }, headers: c.req.raw.headers });
			if (await passwordBreached(deps, newPassword)) {
				return fail(c, hubErrors.passwordBreached, BREACHED_PASSWORD_MESSAGE);
			}
			const { headers, response } = await auth.api.changePassword({
				body: { currentPassword, newPassword, revokeOtherSessions: true },
				headers: c.req.raw.headers,
				returnHeaders: true,
			});
			for (const cookie of headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
			const userId = response.user.id;
			const emailOn = mailers.current() !== undefined;
			db.transaction((tx) => {
				recordAudit(tx, { actor: userId, action: "password_changed" });
				if (emailOn) enqueue(tx, { kind: "email.send", payload: { template: "passwordChanged", userId } });
			});
			if (emailOn) queue.poke();
			// With revokeOtherSessions, Better Auth always answers the new session's token.
			return c.json(describeMe(deps, response.user.id, response.token as string, c.req.header("accept-language")), 200);
		} catch (error) {
			if (!(error instanceof APIError) || error.statusCode !== 400) throw error;
			return fail(c, hubErrors.passwordInvalid, "The current password is wrong.");
		}
	});

	app.openapi(listSessions, (c) => {
		const { user: me } = c.var.caller;
		const current = sessionOf(c.var.caller);
		const rows = db
			.select({
				id: session.id,
				createdAt: session.createdAt,
				updatedAt: session.updatedAt,
				userAgent: session.userAgent,
			})
			.from(session)
			.where(and(eq(session.userId, me.id), gt(session.expiresAt, new Date())))
			.orderBy(asc(session.createdAt))
			.all();
		const sessions = rows.map((row) => ({
			id: row.id,
			createdAt: row.createdAt.toISOString(),
			lastActiveAt: row.updatedAt.toISOString(),
			userAgent: row.userAgent,
			current: row.id === current.id,
		}));
		return c.json({ sessions }, 200);
	});

	app.openapi(revokeSession, (c) => {
		const { user: me } = c.var.caller;
		const revoked = db.transaction(() => {
			const { changes } = db
				.delete(session)
				.where(and(eq(session.id, c.req.valid("param").id), eq(session.userId, me.id)))
				.run();
			if (changes > 0) recordAudit(db, { actor: me.id, action: "session_revoked" });
			return changes > 0;
		});
		if (!revoked) return fail(c, hubErrors.notFound, "No such session.");
		return c.body(null, 204);
	});
}
