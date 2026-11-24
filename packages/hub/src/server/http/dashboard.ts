import { statSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { HubEnv } from "./env.js";

// Vite puts every built file but index.html under assets/, with a hash of its content in its name.
const ASSETS = "/assets/";
const FOREVER = "public, max-age=31536000, immutable";

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/**
 * Serves the dashboard's build (`dist/ui`) after every other route: its files, and its `index.html` for any other
 * path, so the dashboard's router renders it (SPA fallback). `/api` and the paths under it are left to the API, and a missing
 * file under `assets/` answers 404, never the page.
 */
export function dashboardRoutes(app: OpenAPIHono<HubEnv>, uiFolder: string): void {
	const files = serveStatic<HubEnv>({
		root: uiFolder,
		// Called once serveStatic has refused paths that leave the folder, and before it answers.
		rewriteRequestPath: (path, c) => {
			const built = isFile(join(uiFolder, path));
			if (path.startsWith(ASSETS)) {
				if (built) c.header("cache-control", FOREVER);
				return path;
			}
			// The page names the current files, so browsers ask again every time.
			c.header("cache-control", "no-cache");
			return built ? path : "/index.html";
		},
	});
	app.get("*", (c, next) => {
		const path = c.req.path;
		return path === "/api" || path.startsWith("/api/") ? next() : files(c, next);
	});
}
