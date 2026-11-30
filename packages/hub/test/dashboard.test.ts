import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { call, signedIn, tempDataDir, testApp } from "./helpers.js";

const INDEX = '<!doctype html><html lang="en"><title>FixThisPlz</title><div id="root"></div></html>';
const inLanguage = (language: string) => INDEX.replace('lang="en"', `lang="${language}"`);
const SCRIPT = "console.log('dashboard');";
const FONT = "wOF2";

/** A dashboard build as Vite writes it: index.html and hashed files under assets/. */
function dashboardBuild(): string {
	const uiFolder = tempDataDir();
	writeFileSync(join(uiFolder, "index.html"), INDEX);
	mkdirSync(join(uiFolder, "assets"));
	writeFileSync(join(uiFolder, "assets", "index-abc123.js"), SCRIPT);
	writeFileSync(join(uiFolder, "assets", "inter-latin-abc123.woff2"), FONT);
	return uiFolder;
}

describe("the dashboard", () => {
	it.each(["/", "/inbox", "/sign-in", "/profile/sessions"])("answers index.html for %s", async (path) => {
		const { app } = testApp({ uiFolder: dashboardBuild() });

		const response = await call(app, "GET", path);

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toMatch(/^text\/html/);
		expect(response.headers.get("cache-control")).toBe("no-cache");
		expect(await response.text()).toBe(INDEX);
		expect(response.headers.get("vary")).toBe("Cookie, Accept-Language");
	});

	it("writes the language of a signed-out browser, else the hub's default, in <html lang>", async () => {
		const { app } = testApp({ uiFolder: dashboardBuild() });
		const page = (acceptLanguage?: string) =>
			call(app, "GET", "/sign-in", { headers: acceptLanguage ? { "accept-language": acceptLanguage } : {} });

		const french = await page("fr-CA,fr;q=0.9,en;q=0.5");
		expect(await french.text()).toBe(inLanguage("fr"));
		expect(french.headers.get("vary")).toBe("Cookie, Accept-Language");
		expect(await (await page("de-DE")).text()).toBe(inLanguage("en"));
	});

	it("writes the person's language, else their browser's, else the hub's default", async () => {
		const { app } = testApp({ uiFolder: dashboardBuild() });
		const session = await signedIn(app);
		const page = (acceptLanguage: string) =>
			call(app, "GET", "/inbox", { session, headers: { "accept-language": acceptLanguage } });

		await call(app, "PATCH", "/api/v1/settings/general", { session, body: { defaultLanguage: "fr" } });
		expect(await (await page("de")).text()).toBe(inLanguage("fr"));
		expect(await (await page("en-GB")).text()).toBe(inLanguage("en"));
		await call(app, "PATCH", "/api/v1/me", { session, body: { language: "fr" } });
		expect(await (await page("en-GB")).text()).toBe(inLanguage("fr"));
	});

	it("serves the built files, cached for good since their names change with their content", async () => {
		const { app } = testApp({ uiFolder: dashboardBuild() });

		const response = await call(app, "GET", "/assets/index-abc123.js");

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toMatch(/^text\/javascript/);
		expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
		expect(await response.text()).toBe(SCRIPT);
	});

	it("serves the bundled fonts as fonts, which the CSP allows from its own origin only", async () => {
		const { app } = testApp({ uiFolder: dashboardBuild() });

		const response = await call(app, "GET", "/assets/inter-latin-abc123.woff2");

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("font/woff2");
		expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
		expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
	});

	it("answers 404 for a missing built file rather than the page", async () => {
		const { app } = testApp({ uiFolder: dashboardBuild() });

		const response = await call(app, "GET", "/assets/index-gone.js");

		expect(response.status).toBe(404);
		expect(response.headers.get("cache-control")).toBeNull();
	});

	it("carries the security headers", async () => {
		const { app } = testApp({ uiFolder: dashboardBuild() });

		const response = await call(app, "GET", "/inbox");

		expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
	});

	it("does not serve files outside its folder", async () => {
		const { app } = testApp({ uiFolder: dashboardBuild() });

		const response = await call(app, "GET", "/%2e%2e/%2e%2e/etc/passwd");

		expect(await response.text()).not.toContain("root:");
	});

	it("is not served without a build, as in the tests and behind the Vite dev server", async () => {
		const { app } = testApp();

		expect((await call(app, "GET", "/inbox")).status).toBe(404);
	});
});

describe("/api paths next to the dashboard", () => {
	it("still reach their routes", async () => {
		const { app } = testApp({ uiFolder: dashboardBuild() });

		const response = await call(app, "GET", "/api/v1/setup");

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ needed: true });
	});

	it("answer the reference page at /api/docs, signed out too, though it sits under /api", async () => {
		const { app } = testApp({ uiFolder: dashboardBuild() });

		const response = await call(app, "GET", "/api/docs");

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toMatch(/^text\/html/);
		expect(await response.text()).toBe(INDEX);
		expect((await call(app, "GET", "/api/docs/more")).status).toBe(404);
	});

	it.each([
		["GET", "/api/v1/nothing-here"],
		["GET", "/api/nothing-here"],
		["GET", "/api"],
		["POST", "/api/v1/nothing-here"],
	])("answer a JSON 404 for an unknown %s %s, never the page", async (method, path) => {
		const { app } = testApp({ uiFolder: dashboardBuild() });

		const response = await call(app, method, path);

		expect(response.status).toBe(404);
		expect(response.headers.get("content-type")).toMatch(/^application\/json/);
		expect(await response.json()).toMatchObject({ code: "hub_not_found" });
	});
});
