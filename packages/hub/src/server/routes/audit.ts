import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { auditFiltersSchema, auditPageSchema } from "../../shared/audit.js";
import { hubErrors } from "../../shared/errors.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { listAudit } from "../audit.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";

const listRoute = createRoute({
	method: "get",
	path: "/api/v1/audit",
	tags: ["Audit"],
	summary: "The audit: who did what and when, 50 entries a page, newest first (admin)",
	description:
		"Entries are never changed or deleted but by their retention (Settings → Privacy). An entry's values never hold a password, token, URL, secret, typed e-mail or description.",
	middleware: [requireSignedIn] as const,
	request: { query: auditFiltersSchema },
	responses: {
		200: { description: "A page of entries", content: { "application/json": { schema: auditPageSchema } } },
		400: errorResponse("An unknown group, a bad date or cursor (`hub_invalid_request`)"),
		401: errorResponse("Not signed in (`hub_unauthenticated`)"),
		403: errorResponse("Not an admin (`hub_forbidden`)"),
	},
});

/** Settings → Audit (spec §11.4), for admins. */
export function auditRoutes(app: OpenAPIHono<HubEnv>, { db }: RouteDeps): void {
	app.openapi(listRoute, (c) =>
		isAdmin(actorOf(db, c.var.signedIn))
			? c.json(listAudit(db, c.req.valid("query")), 200)
			: fail(c, hubErrors.forbidden, "Only an admin reads the audit."),
	);
}
