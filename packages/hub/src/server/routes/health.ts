import { accessSync, constants, existsSync } from "node:fs";
import { join } from "node:path";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppDeps } from "../app.js";
import { appliedMigrations, shippedMigrations } from "../db/database.js";
import type { HubEnv } from "../http/env.js";
import { PUBLIC } from "../http/openapi.js";
import { SCREENSHOTS_FOLDER } from "../screenshots.js";

const check = z.enum(["ok", "failed"]);
const checks = z.object({ database: check, migrations: check, storage: check });

const live = createRoute({
	method: "get",
	...PUBLIC,
	path: "/health/live",
	tags: ["Health"],
	summary: "The process is up",
	responses: {
		200: {
			description: "The hub process answers",
			content: { "application/json": { schema: z.object({ status: z.literal("ok") }) } },
		},
	},
});

const ready = createRoute({
	method: "get",
	...PUBLIC,
	path: "/health/ready",
	tags: ["Health"],
	summary: "The hub can serve requests",
	description:
		"Never a path, a version or a count. The soft signals (disk space, backups, dead jobs) are at `GET /api/v1/status` and never make the hub not ready.",
	responses: {
		200: {
			description: "The database answers, every migration is applied, the data folder and `screenshots/` are writable",
			content: { "application/json": { schema: z.object({ status: z.literal("ok"), checks }) } },
		},
		503: {
			description: "A check failed, or the hub is stopping",
			content: { "application/json": { schema: z.object({ status: z.literal("unavailable"), checks }) } },
		},
	},
});

const passes = (run: () => boolean): "ok" | "failed" => {
	try {
		return run() ? "ok" : "failed";
	} catch {
		return "failed";
	}
};

const writable = (folder: string) => {
	accessSync(folder, constants.W_OK);
	return true;
};

/** `/health/live` and `/health/ready` (spec §12), outside `/api`: no session. */
export function healthRoutes(app: OpenAPIHono<HubEnv>, { db, migrationsFolder, config, lifecycle }: AppDeps): void {
	const shipped = shippedMigrations(migrationsFolder);
	const screenshots = join(config.dataDir, SCREENSHOTS_FOLDER);

	app.openapi(live, (c) => c.json({ status: "ok" as const }, 200, { "cache-control": "no-store" }));
	app.openapi(ready, (c) => {
		const measured = {
			database: passes(() => db.$client.prepare("SELECT 1").pluck().get() === 1),
			migrations: passes(() => appliedMigrations(db) === shipped),
			// The screenshots' folder appears with the first screenshot, in the data folder.
			storage: passes(() => writable(config.dataDir) && (!existsSync(screenshots) || writable(screenshots))),
		};
		const ok = !lifecycle.stopping && Object.values(measured).every((result) => result === "ok");
		const headers = { "cache-control": "no-store" };
		return ok
			? c.json({ status: "ok" as const, checks: measured }, 200, headers)
			: c.json({ status: "unavailable" as const, checks: measured }, 503, headers);
	});
}
