import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { hubErrors } from "../../shared/errors.js";
import { hubStatusSchema } from "../../shared/status.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import { readStatus } from "../status.js";

const statusRoute = createRoute({
	method: "get",
	path: "/api/v1/status",
	tags: ["Health"],
	summary: "The soft signals: disk space, dead jobs, backups, a secret rotation (admin)",
	description: "What Settings → Backups and the warning dot read; none of them makes the hub not ready.",
	middleware: [requireSignedIn] as const,
	responses: {
		200: { description: "The signals", content: { "application/json": { schema: hubStatusSchema } } },
		401: errorResponse("Not signed in (`hub_unauthenticated`)"),
		403: errorResponse("Not an admin (`hub_forbidden`)"),
	},
});

/** `GET /status` (spec §12), for admins. */
export function statusRoutes(app: OpenAPIHono<HubEnv>, { db, config }: RouteDeps): void {
	app.openapi(statusRoute, (c) =>
		isAdmin(actorOf(db, c.var.signedIn))
			? c.json(readStatus(db, config, new Date()), 200)
			: fail(c, hubErrors.forbidden, "Only an admin reads the hub's status."),
	);
}
