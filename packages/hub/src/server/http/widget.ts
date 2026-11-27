import { statSync } from "node:fs";
import { basename, join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import type { HubEnv } from "./env.js";
import { fail } from "./errors.js";

// tsup names every file of the CDN build but index.js with a hash of its content.
const ENTRY = "index.js";
const FOREVER = "public, max-age=31536000, immutable";

/** Lets any site load the answer as a module script (CORS without credentials) and embed it (CORP). */
function crossOrigin(c: Context<HubEnv>): void {
	c.header("access-control-allow-origin", "*");
	c.header("cross-origin-resource-policy", "cross-origin");
}

/**
 * Serves the widget's CDN build (spec §12) under `/widget/`, readable from any site (a cross-origin module script
 * needs CORS), and redirects `/widget.js` to its `index.js`, so its chunks, imported by relative path, load from
 * beside it. `index.js` is revalidated each time, the hashed chunks cached for good; any other path under `/widget/`
 * answers 404, never the dashboard's page. Register it before `dashboardRoutes()`.
 */
export function widgetRoutes(app: OpenAPIHono<HubEnv>, widgetFolder: string): void {
	const files = serveStatic<HubEnv>({
		root: widgetFolder,
		// Called once serveStatic has refused paths that leave the folder, and before it answers: headers set later
		// would not reach its answer, and a 404 must not be cached for good.
		rewriteRequestPath: (requested, c) => {
			const path = requested.slice("/widget".length);
			if (statSync(join(widgetFolder, path), { throwIfNoEntry: false })?.isFile()) {
				crossOrigin(c);
				c.header("cache-control", basename(path) === ENTRY ? "no-cache" : FOREVER);
			}
			return path;
		},
	});
	app.get("/widget.js", (c) => {
		// A browser checks CORS on each step of a cross-origin module script's redirects.
		crossOrigin(c);
		c.header("cache-control", "no-cache");
		// Relative, so it still points beside it when a proxy serves the hub under a path.
		return c.redirect(`widget/${ENTRY}`, 302);
	});
	app.get("/widget/*", files, (c) => fail(c, hubErrors.notFound, "No such widget file."));
}
