import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { APIError } from "better-auth";
import { and, asc, eq, gt } from "drizzle-orm";
import {
	type Me,
	meSchema,
	preferencesPatchSchema,
	preferencesSchema,
	sessionInfoSchema,
} from "../../shared/account.js";
import { hubErrors } from "../../shared/errors.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../shared/passwords.js";
import type { RouteDeps } from "../app.js";
import { session, user } from "../db/schema/index.js";
import { csrfTokenFor } from "../http/browser-writes.js";
import type { HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import { changePreferences, readPreferences } from "../preferences.js";

/** The `Me` answer for a user and the session they use now. */
export function describeMe({ db, csrfKey }: RouteDeps, userId: string, sessionToken: string): Me {
	const row = db
		.select({ id: user.id, name: user.name, email: user.email, role: user.role })
		.from(user)
		.where(eq(user.id, userId))
		.get();
	if (!row) throw new Error("The session's user does not exist");
	return { user: row, csrfToken: csrfTokenFor(csrfKey, sessionToken) };
}

/** A password field, with Better Auth's bounds. */
export const passwordSchema = z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH);

/** A person's display name. */
export const nameSchema = z.string().trim().min(1).max(100);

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
	summary: "Change one's own name",
	middleware: [requireSignedIn] as const,
	request: { body: { content: { "application/json": { schema: z.object({ name: nameSchema }) } }, required: true } },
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

const changePassword = createRoute({
	method: "post",
	path: "/api/v1/me/password",
	tags: ["Me"],
	summary: "Change one's password; every other session ends",
	description: "Answers the new session of this browser, with its new CSRF token.",
	middleware: [requireSignedIn] as const,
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
		400: errorResponse("Invalid body (`hub_invalid_request`) or wrong current password (`hub_password_invalid`)"),
		401: signedOut,
		403: refusedWrite,
	},
});

const listSessions = createRoute({
	method: "get",
	path: "/api/v1/me/sessions",
	tags: ["Me"],
	summary: "One's sign-in sessions that have not expired",
	middleware: [requireSignedIn] as const,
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
	path: "/api/v1/me/sessions/{id}",
	tags: ["Me"],
	summary: "End one of one's sessions",
	middleware: [requireSignedIn] as const,
	request: { params: z.object({ id: z.string() }) },
	responses: {
		204: { description: "The session ended" },
		401: signedOut,
		403: refusedWrite,
		404: errorResponse("No such session of this user (`hub_not_found`)"),
	},
});

/** The profile API (spec §6.3, §7.2): every user manages their own name, password, sessions and dashboard options. */
export function meRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, auth } = deps;

	app.openapi(getMe, (c) => {
		const { user: me, session: current } = c.var.signedIn;
		return c.json(describeMe(deps, me.id, current.token), 200);
	});

	app.openapi(patchMe, (c) => {
		const { user: me, session: current } = c.var.signedIn;
		db.update(user)
			.set({ name: c.req.valid("json").name })
			.where(eq(user.id, me.id))
			.run();
		return c.json(describeMe(deps, me.id, current.token), 200);
	});

	app.openapi(getPreferences, (c) => c.json(readPreferences(db, c.var.signedIn.user.id), 200));

	app.openapi(patchPreferences, (c) => c.json(changePreferences(db, c.var.signedIn.user.id, c.req.valid("json")), 200));

	app.openapi(changePassword, async (c) => {
		const { currentPassword, newPassword } = c.req.valid("json");
		try {
			const { headers, response } = await auth.api.changePassword({
				body: { currentPassword, newPassword, revokeOtherSessions: true },
				headers: c.req.raw.headers,
				returnHeaders: true,
			});
			for (const cookie of headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
			// With revokeOtherSessions, Better Auth always answers the new session's token.
			return c.json(describeMe(deps, response.user.id, response.token as string), 200);
		} catch (error) {
			if (!(error instanceof APIError) || error.statusCode !== 400) throw error;
			return fail(c, hubErrors.passwordInvalid, "The current password is wrong.");
		}
	});

	app.openapi(listSessions, (c) => {
		const { user: me, session: current } = c.var.signedIn;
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
		const { user: me } = c.var.signedIn;
		const { changes } = db
			.delete(session)
			.where(and(eq(session.id, c.req.valid("param").id), eq(session.userId, me.id)))
			.run();
		if (changes === 0) return fail(c, hubErrors.notFound, "No such session.");
		return c.body(null, 204);
	});
}
