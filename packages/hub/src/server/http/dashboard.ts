import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { API_DOCS_PATH } from "../../shared/api-snippets.js";
import type { HubAuth } from "../auth/auth.js";
import type { HubDatabase } from "../db/database.js";
import { languageFor } from "../preferences.js";
import type { HubEnv } from "./env.js";

// Vite puts every built file but index.html under assets/, with a hash of its content in its name.
const ASSETS = "/assets/";
const FOREVER = "public, max-age=31536000, immutable";
// The page's language as index.html is built; the hub writes each request's own in its place.
const BUILT_LANGUAGE = '<html lang="en">';

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/**
 * Serves the dashboard's build (`dist/ui`) after every other route: its files, and its `index.html` for any other
 * path, so the dashboard's router renders it (SPA fallback), with `<html lang>` in the language of the person signed
 * in or of the browser (spec §9). `/api` and the paths under it are left to the API, but for the reference page
 * (`API_DOCS_PATH`), and a missing file under `assets/` answers 404, never the page.
 */
export function dashboardRoutes(
	app: OpenAPIHono<HubEnv>,
	uiFolder: string,
	deps: { db: HubDatabase; auth: HubAuth },
): void {
	const index = readFileSync(join(uiFolder, "index.html"), "utf8");
	const files = serveStatic<HubEnv>({
		root: uiFolder,
		// Called once serveStatic has refused paths that leave the folder, and before it answers.
		rewriteRequestPath: (path, c) => {
			if (path.startsWith(ASSETS) && isFile(join(uiFolder, path))) c.header("cache-control", FOREVER);
			return path;
		},
	});
	app.get("*", async (c, next) => {
		const path = c.req.path;
		if (path !== API_DOCS_PATH && (path === "/api" || path.startsWith("/api/"))) return next();
		if (path.startsWith(ASSETS) || (path !== "/index.html" && isFile(join(uiFolder, path)))) return files(c, next);
		const signedIn = await deps.auth.api.getSession({ headers: c.req.raw.headers });
		const language = languageFor(deps.db, signedIn?.user.id, c.req.header("accept-language"));
		// The page names the current files, so browsers ask again every time; its language follows the cookie and the browser.
		c.header("cache-control", "no-cache");
		c.header("vary", "Cookie, Accept-Language");
		return c.html(index.replace(BUILT_LANGUAGE, `<html lang="${language}">`));
	});
}
