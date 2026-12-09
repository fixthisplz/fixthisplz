import { DEFAULT_MASKING, parseWidgetSettings } from "@fixthisplz/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addOrigin, createProject, replacePublicKey, updateProject } from "../src/server/projects.js";
import { signedIn, testApp } from "./helpers.js";

type Hub = ReturnType<typeof testApp>;

const SITE = "https://shop.example.com";

afterEach(() => {
	vi.useRealTimers();
});

/** A hub with one project allowing `SITE`. */
function hubWithProject() {
	const hub = testApp();
	const project = createProject(hub.db, { name: "Shop", color: "purple" });
	addOrigin(hub.db, project.id, SITE);
	return { hub, project, key: project.publicKey };
}

/** Reads the widget settings as the widget does: a simple GET from `SITE`, no cookie. */
async function read(
	hub: Hub,
	key: string,
	{
		origin = SITE,
		address = "198.51.100.7",
		headers = {},
	}: { origin?: string | null; address?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
	const all = new Headers(headers);
	if (origin !== null) all.set("origin", origin);
	const env = { incoming: { socket: { remoteAddress: address } } };
	return hub.app.request(`https://bugs.example.com/api/v1/projects/${key}/widget-settings`, { headers: all }, env);
}

const json = async (response: Response) => ({ status: response.status, body: await response.json() });

describe("GET /api/v1/projects/{publicKey}/widget-settings", () => {
	it("answers the project's masking setting to an allowed origin, cached a minute, with CORS", async () => {
		const { hub, key } = hubWithProject();

		const response = await read(hub, key);

		expect(await json(response)).toEqual({ status: 200, body: { masking: DEFAULT_MASKING } });
		expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
		expect(response.headers.get("access-control-allow-credentials")).toBeNull();
		expect(response.headers.get("vary")).toContain("Origin");
		expect(response.headers.get("cache-control")).toBe("public, max-age=60");
	});

	it("answers the setting as changed, off included", async () => {
		const { hub, project, key } = hubWithProject();
		updateProject(hub.db, project.id, { masking: { enabled: false, keys: ["ticket"] } });

		expect((await json(await read(hub, key))).body).toEqual({ masking: { enabled: false, keys: ["ticket"] } });
	});

	it("adds the display and appearance values that differ from the defaults, each part only when it has one", async () => {
		const { hub, project, key } = hubWithProject();
		updateProject(hub.db, project.id, {
			widgetDisplay: { display: { mode: "reveal", revealDays: 7 }, appearance: { theme: "auto" } },
		});

		expect((await json(await read(hub, key))).body).toEqual({
			masking: DEFAULT_MASKING,
			display: { mode: "reveal", revealDays: 7 },
		});
	});

	it("answers what the schema package's parser keeps whole", async () => {
		const { hub, project, key } = hubWithProject();
		updateProject(hub.db, project.id, {
			masking: { enabled: true, keys: ["ticket"] },
			widgetDisplay: {
				display: { mode: "hidden", linkName: "review" },
				appearance: {
					position: "middle-left",
					label: "Signaler",
					icon: "megaphone",
					buttonSize: 40,
					buttonColor: "#FFE066",
					accentColor: "#0A0A0A",
					theme: "dark",
					radius: 0,
				},
			},
		});

		const { body } = await json(await read(hub, key));

		expect(parseWidgetSettings(body)).toEqual(body);
	});

	it.each([
		["without an Origin", null],
		["from another site", "https://evil.example.net"],
	])("refuses a request %s with 403 fixthisplz_not_allowed and no CORS header", async (_case, origin) => {
		const { hub, key } = hubWithProject();

		const response = await read(hub, key, { origin });

		expect(await json(response)).toMatchObject({ status: 403, body: { code: "fixthisplz_not_allowed" } });
		expect(response.headers.get("access-control-allow-origin")).toBeNull();
		expect(response.headers.get("cache-control")).toBe("no-store");
	});

	it("answers a same-origin page, which sends no Origin, when the project allows the hub's own origin", async () => {
		const { hub, project, key } = hubWithProject();
		const sameOrigin = { origin: null, headers: { "sec-fetch-site": "same-origin" } };

		expect((await read(hub, key, sameOrigin)).status).toBe(403);
		addOrigin(hub.db, project.id, "https://bugs.example.com");
		const response = await read(hub, key, sameOrigin);

		expect(await json(response)).toEqual({ status: 200, body: { masking: DEFAULT_MASKING } });
		expect((await read(hub, key, { origin: null, headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
	});

	it("refuses an unknown key with 404 fixthisplz_disabled and no CORS header", async () => {
		const { hub } = hubWithProject();

		const response = await read(hub, "pk_unknown");

		expect(await json(response)).toMatchObject({ status: 404, body: { code: "fixthisplz_disabled" } });
		expect(response.headers.get("access-control-allow-origin")).toBeNull();
		expect(response.headers.get("cache-control")).toBe("no-store");
	});

	it("refuses an archived project's key, with CORS for its own sites only", async () => {
		const { hub, project, key } = hubWithProject();
		updateProject(hub.db, project.id, { archived: true });

		const response = await read(hub, key);
		const elsewhere = await read(hub, key, { origin: "https://evil.example.net" });

		expect(await json(response)).toMatchObject({ status: 404, body: { code: "fixthisplz_disabled" } });
		expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
		expect(elsewhere.status).toBe(404);
		expect(elsewhere.headers.get("access-control-allow-origin")).toBeNull();
	});

	it("answers for the replaced key during its grace, and refuses it past it", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const { hub, project, key } = hubWithProject();
		replacePublicKey(hub.db, project.id, { grace: true });

		expect((await read(hub, key)).status).toBe(200);
		vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000 + 1);
		expect((await read(hub, key)).status).toBe(404);
	});

	it("answers 60 requests a minute per address, then 429 fixthisplz_rate_limited", async () => {
		const { hub, key } = hubWithProject();

		for (let index = 0; index < 60; index++) expect((await read(hub, key)).status).toBe(200);
		const limited = await read(hub, key);

		expect(await json(limited)).toMatchObject({ status: 429, body: { code: "fixthisplz_rate_limited" } });
		expect(limited.headers.get("cache-control")).toBe("no-store");
		expect((await read(hub, key, { address: "198.51.100.8" })).status).toBe(200);
	});

	it("does not read the session cookie", async () => {
		const { hub, key } = hubWithProject();
		const admin = await signedIn(hub.app);

		const response = await read(hub, key, { headers: { cookie: admin.cookie } });

		expect(response.status).toBe(200);
		expect(response.headers.get("set-cookie")).toBeNull();
	});

	it("is declared in OpenAPI under the public endpoint", async () => {
		const { hub } = hubWithProject();

		const { paths } = (await (await hub.app.request("https://bugs.example.com/api/v1/openapi.json")).json()) as {
			paths: Record<string, Record<string, { tags?: string[] }>>;
		};

		expect(paths["/api/v1/projects/{publicKey}/widget-settings"]?.get?.tags).toEqual(["Public endpoint"]);
	});
});
