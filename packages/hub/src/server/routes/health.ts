import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppDeps } from "../app.js";
import { isDatabaseReady } from "../db/database.js";
import type { HubEnv } from "../http/env.js";

const ok = z.object({ status: z.literal("ok") });

const live = createRoute({
	method: "get",
	path: "/health/live",
	tags: ["Health"],
	summary: "The process is up",
	responses: {
		200: { description: "The hub process answers", content: { "application/json": { schema: ok } } },
	},
});

const ready = createRoute({
	method: "get",
	path: "/health/ready",
	tags: ["Health"],
	summary: "The hub can serve requests",
	responses: {
		200: {
			description: "The database is open and every migration is applied",
			content: { "application/json": { schema: ok } },
		},
		503: {
			description: "The database is closed or a migration is not applied",
			content: { "application/json": { schema: z.object({ status: z.literal("unavailable") }) } },
		},
	},
});

export function healthRoutes(app: OpenAPIHono<HubEnv>, { db, migrationsFolder }: AppDeps): void {
	app.openapi(live, (c) => c.json({ status: "ok" as const }, 200));
	app.openapi(ready, (c) =>
		isDatabaseReady(db, migrationsFolder)
			? c.json({ status: "ok" as const }, 200)
			: c.json({ status: "unavailable" as const }, 503),
	);
}
