import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { call, tempDataDir, testApp } from "./helpers.js";

const INDEX = "import('./chunk-AB12CD34.js');";
const CHUNK = "export const a = 1;";

/** The widget's CDN build as tsup writes it: index.js and chunks named with a hash of their content. */
function widgetBuild(): string {
	const widgetFolder = tempDataDir();
	writeFileSync(join(widgetFolder, "index.js"), INDEX);
	writeFileSync(join(widgetFolder, "chunk-AB12CD34.js"), CHUNK);
	return widgetFolder;
}

/** A dashboard build, to check the widget's paths never fall back to its page. */
function dashboardBuild(): string {
	const uiFolder = tempDataDir();
	writeFileSync(join(uiFolder, "index.html"), "<!doctype html><title>FixThisPlz</title>");
	return uiFolder;
}

describe("the widget served by the hub", () => {
	it("redirects /widget.js to the build's index.js, beside its chunks, revalidated each time and readable by any site", async () => {
		const { app } = testApp({ widgetFolder: widgetBuild() });

		const response = await call(app, "GET", "/widget.js", { origin: "https://shop.example.com" });

		expect(response.status).toBe(302);
		// Relative, so it also holds behind a proxy that serves the hub under a path.
		expect(response.headers.get("location")).toBe("widget/index.js");
		expect(response.headers.get("cache-control")).toBe("no-cache");
		// A browser checks CORS on each step of a cross-origin module script's redirects.
		expect(response.headers.get("access-control-allow-origin")).toBe("*");
	});

	it("serves index.js as a script any site may load, revalidated since its name stays the same", async () => {
		const { app } = testApp({ widgetFolder: widgetBuild() });

		const response = await call(app, "GET", "/widget/index.js", { origin: "https://shop.example.com" });

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toMatch(/^text\/javascript/);
		expect(response.headers.get("access-control-allow-origin")).toBe("*");
		expect(response.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
		expect(response.headers.get("cache-control")).toBe("no-cache");
		expect(await response.text()).toBe(INDEX);
	});

	it("serves a chunk cached for good, since its name changes with its content", async () => {
		const { app } = testApp({ widgetFolder: widgetBuild() });

		const response = await call(app, "GET", "/widget/chunk-AB12CD34.js");

		expect(response.status).toBe(200);
		expect(response.headers.get("access-control-allow-origin")).toBe("*");
		expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
		expect(await response.text()).toBe(CHUNK);
	});

	it.each(["/widget/gone.js", "/widget/", "/widget/%2e%2e%2fsecret.js"])(
		"answers 404 for %s, never the dashboard's page",
		async (path) => {
			const { app } = testApp({ widgetFolder: widgetBuild(), uiFolder: dashboardBuild() });

			const response = await call(app, "GET", path);

			expect(response.status).toBe(404);
			const body = await response.text();
			expect(body).not.toContain("<title>");
			expect(response.headers.get("cache-control")).toBeNull();
		},
	);

	it("is not served without a build, as in the tests and behind the Vite dev server", async () => {
		const { app } = testApp();

		expect((await call(app, "GET", "/widget.js")).status).toBe(404);
		expect((await call(app, "GET", "/widget/index.js")).status).toBe(404);
	});
});
