import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { APIError } from "better-auth";
import { createdApiKeySchema, hubApiKeySchema, newApiKeySchema, ownApiKeysSchema } from "../../shared/api-keys.js";
import { hubErrors } from "../../shared/errors.js";
import { isAdmin } from "../access.js";
import { createApiKey, listAllKeys, listOwnKeys, revokeApiKey } from "../api-keys.js";
import type { RouteDeps } from "../app.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { SESSION_ONLY, sessionOnly } from "../http/key-rules.js";
import { requireSignedIn } from "../http/session.js";
import { readSecuritySettings } from "../settings.js";

const tags = ["API keys"];
const params = z.object({ id: z.coerce.number().int() });
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const refused = errorResponse(
	"Made with an API key (`hub_key_not_allowed`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const notAdmin = errorResponse(
	"Not an admin (`hub_forbidden`), made with an API key (`hub_key_not_allowed`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);

const listMine = createRoute({
	method: "get",
	...SESSION_ONLY,
	path: "/api/v1/me/keys",
	tags,
	summary: "One's personal API keys, oldest first, expired ones included (never their secrets)",
	middleware: [requireSignedIn, sessionOnly] as const,
	responses: {
		200: {
			description: "One's keys, and the limits a new one meets",
			content: { "application/json": { schema: ownApiKeysSchema } },
		},
		401: signedOut,
		403: refused,
	},
});

const createMine = createRoute({
	method: "post",
	...SESSION_ONLY,
	path: "/api/v1/me/keys",
	tags,
	summary: "Create a personal API key, with one's password; its secret is answered this once",
	description:
		"Send the key as `Authorization: Bearer sk_…`: it has its owner's rights as they are at each request, or only their reads with `readOnly`. `expiresAt` null never expires, only while Settings → Security sets no longest lifetime. With e-mail on, the owner is told by e-mail.",
	middleware: [requireSignedIn, sessionOnly] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: newApiKeySchema.meta({
						example: { name: "Nightly export", readOnly: true, expiresAt: "2027-03-01T00:00:00.000Z", password: "…" },
					}),
				},
			},
			required: true,
		},
	},
	responses: {
		201: {
			description: "The key as lists show it, and its secret",
			content: { "application/json": { schema: createdApiKeySchema } },
		},
		400: errorResponse(
			"Invalid body, or an expiry past the longest lifetime (`hub_invalid_request`); wrong password (`hub_password_invalid`)",
		),
		401: signedOut,
		403: refused,
		409: errorResponse("One holds the most keys a person may (`hub_key_limit`)"),
	},
});

const revokeMine = createRoute({
	method: "delete",
	...SESSION_ONLY,
	path: "/api/v1/me/keys/{id}",
	tags,
	summary: "Revoke one of one's keys: it stops working at once",
	middleware: [requireSignedIn, sessionOnly] as const,
	request: { params },
	responses: {
		204: { description: "The key is deleted" },
		401: signedOut,
		403: refused,
		404: errorResponse("No such key of one's own (`hub_not_found`)"),
	},
});

const listEvery = createRoute({
	method: "get",
	...SESSION_ONLY,
	path: "/api/v1/api-keys",
	tags,
	summary: "Every personal API key of the hub, with its owner (admin)",
	middleware: [requireSignedIn, sessionOnly] as const,
	responses: {
		200: {
			description: "Every key, oldest first",
			content: { "application/json": { schema: z.object({ keys: z.array(hubApiKeySchema) }) } },
		},
		401: signedOut,
		403: notAdmin,
	},
});

const revokeAny = createRoute({
	method: "delete",
	...SESSION_ONLY,
	path: "/api/v1/api-keys/{id}",
	tags,
	summary: "Revoke anyone's key (admin)",
	middleware: [requireSignedIn, sessionOnly] as const,
	request: { params },
	responses: {
		204: { description: "The key is deleted" },
		401: signedOut,
		403: notAdmin,
		404: errorResponse("No such key (`hub_not_found`)"),
	},
});

/** Personal API keys (spec §6.5, §7.2): one's own in the profile, every key for admins; all session only. */
export function apiKeyRoutes(app: OpenAPIHono<HubEnv>, { db, auth, mailers, queue }: RouteDeps): void {
	app.openapi(listMine, (c) => {
		const { apiKeysPerPerson, apiKeyMaxLifetimeDays } = readSecuritySettings(db);
		return c.json(
			{
				keys: listOwnKeys(db, c.var.caller.user.id),
				limits: { keysPerPerson: apiKeysPerPerson, maxLifetimeDays: apiKeyMaxLifetimeDays },
			},
			200,
		);
	});

	app.openapi(createMine, async (c) => {
		const { name, readOnly, expiresAt, password } = c.req.valid("json");
		try {
			await auth.api.verifyPassword({ body: { password }, headers: c.req.raw.headers });
		} catch (error) {
			if (!(error instanceof APIError) || error.statusCode !== 400) throw error;
			return fail(c, hubErrors.passwordInvalid, "The password is wrong.");
		}
		const userId = c.var.caller.user.id;
		const emailOn = mailers.current() !== undefined;
		const created = createApiKey(
			db,
			userId,
			{ name, readOnly, expiresAt: expiresAt === null ? null : new Date(expiresAt) },
			readSecuritySettings(db),
			{ emailOwner: emailOn },
		);
		if (created === "limit") return fail(c, hubErrors.keyLimit, "You hold the most API keys a person may.");
		if (created === "lifetime") {
			return fail(c, hubErrors.invalidRequest, "expiresAt: in the future, and within the longest key lifetime.");
		}
		if (emailOn) queue.poke();
		return c.json(created, 201);
	});

	app.openapi(revokeMine, (c) => {
		const me = c.var.caller.user.id;
		if (!revokeApiKey(db, c.req.valid("param").id, { actor: me, ownerId: me })) {
			return fail(c, hubErrors.notFound, "No such key.");
		}
		return c.body(null, 204);
	});

	app.openapi(listEvery, (c) => {
		if (!isAdmin(actorOf(db, c.var.caller))) return fail(c, hubErrors.forbidden, "Only an admin sees every key.");
		return c.json({ keys: listAllKeys(db) }, 200);
	});

	app.openapi(revokeAny, (c) => {
		if (!isAdmin(actorOf(db, c.var.caller))) return fail(c, hubErrors.forbidden, "Only an admin revokes others' keys.");
		if (!revokeApiKey(db, c.req.valid("param").id, { actor: c.var.caller.user.id })) {
			return fail(c, hubErrors.notFound, "No such key.");
		}
		return c.body(null, 204);
	});
}
