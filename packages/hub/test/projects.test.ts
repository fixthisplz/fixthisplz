import { existsSync } from "node:fs";
import { DEFAULT_APPEARANCE, DEFAULT_DISPLAY, DEFAULT_MASKING, limits } from "@fixthisplz/schema";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memberAccess, projectOrigins, projects, reports } from "../src/server/db/schema/index.js";
import { projectForPublicKey } from "../src/server/projects.js";
import { sealedScreenshotPath } from "../src/server/screenshots.js";
import type { Rights } from "../src/shared/access.js";
import { call, HUB_URL, memberSignedIn, signedIn, type TestSession, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

type Hub = ReturnType<typeof testApp>;
type ProjectBody = {
	id: number;
	name: string;
	color: string;
	rights: Rights;
	archivedAt: string | null;
	key: {
		publicKey: string;
		endpoint: string;
		settingsUrl: string;
		widgetUrl: string;
		previousKeyExpiresAt: string | null;
	} | null;
	masking: { enabled: boolean; keys: string[] } | null;
	widgetDisplay: { display: Record<string, unknown>; appearance: Record<string, unknown> } | null;
};

const NONE: Rights = { reports: "none", settings: "none", notifications: "none" };
const ALL: Rights = { reports: "write", settings: "write", notifications: "write" };
const only = (area: keyof Rights, level: Rights[keyof Rights]): Rights => ({ ...NONE, [area]: level });

afterEach(() => {
	vi.useRealTimers();
});

async function newProject(hub: Hub, admin: TestSession, name = "Site", color?: string): Promise<ProjectBody> {
	const response = await call(hub.app, "POST", "/api/v1/projects", { session: admin, body: { name, color } });
	expect(response.status).toBe(201);
	return (await response.json()) as ProjectBody;
}

/** An admin with project A and B, and a member with the given rights on A only (or `all` on every project). */
async function hubWith(rights: Rights, scope: "projects" | "all" = "projects") {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const a = await newProject(hub, admin, "A");
	const b = await newProject(hub, admin, "B");
	const access = scope === "all" ? { scope, rights } : { scope, projects: [{ projectId: a.id, rights }] };
	const member = await memberSignedIn(hub, access);
	return { hub, admin, member, a, b };
}

const json = async (response: Response) => ({ status: response.status, body: await response.json() });

describe("POST /api/v1/projects", () => {
	it("lets an admin create a project with a new public key and the snippet's endpoint", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const project = await newProject(hub, admin, "  Boulangerie Martin  ", "orange");

		expect(project).toEqual({
			id: expect.any(Number),
			name: "Boulangerie Martin",
			color: "orange",
			createdAt: expect.any(String),
			archivedAt: null,
			rights: ALL,
			key: {
				publicKey: expect.stringMatching(/^pk_[A-Za-z0-9_-]{24}$/),
				endpoint: `${HUB_URL}/api/v1/projects/${project.key?.publicKey}/reports`,
				settingsUrl: `${HUB_URL}/api/v1/projects/${project.key?.publicKey}/widget-settings`,
				widgetUrl: `${HUB_URL}/widget.js`,
				previousKeyExpiresAt: null,
			},
			masking: DEFAULT_MASKING,
			widgetDisplay: { display: DEFAULT_DISPLAY, appearance: DEFAULT_APPEARANCE },
		});
	});

	it("gives a project purple by default and each project its own key", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const a = await newProject(hub, admin, "A");
		const b = await newProject(hub, admin, "B");

		expect(a.color).toBe("purple");
		expect(a.key?.publicKey).not.toBe(b.key?.publicKey);
	});

	it.each([
		[{ name: "   " }, "an empty name"],
		[{ name: "x".repeat(101) }, "a long name"],
		[{ name: "Site", color: "#ff0000" }, "a colour outside the palette"],
	])("refuses %j (%s)", async (body, _reason) => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const response = await call(hub.app, "POST", "/api/v1/projects", { session: admin, body });

		expect(await json(response)).toMatchObject({ status: 400, body: { code: "hub_invalid_request" } });
	});

	it("refuses a member, even with every right on every project", async () => {
		const hub = testApp();
		await signedIn(hub.app);
		const member = await memberSignedIn(hub, { scope: "all", rights: ALL });

		const response = await call(hub.app, "POST", "/api/v1/projects", { session: member, body: { name: "Mine" } });

		expect(await json(response)).toMatchObject({ status: 403, body: { code: "hub_forbidden" } });
		expect(hub.db.select().from(projects).all()).toEqual([]);
	});

	it("refuses a signed-out visitor", async () => {
		const hub = testApp();
		await signedIn(hub.app);

		const response = await call(hub.app, "POST", "/api/v1/projects", { body: { name: "Site" } });

		expect(response.status).toBe(401);
	});
});

describe("GET /api/v1/projects", () => {
	const names = async (hub: Hub, session: TestSession) => {
		const response = await call(hub.app, "GET", "/api/v1/projects", { session });
		expect(response.status).toBe(200);
		return ((await response.json()) as { projects: ProjectBody[] }).projects;
	};

	it("shows an admin every project by name, archived ones too", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		await newProject(hub, admin, "zeta");
		const archived = await newProject(hub, admin, "Alpha");
		await call(hub.app, "PATCH", `/api/v1/projects/${archived.id}`, { session: admin, body: { archived: true } });

		const list = await names(hub, admin);

		expect(list.map((project) => project.name)).toEqual(["Alpha", "zeta"]);
		expect(list[0]?.archivedAt).toEqual(expect.any(String));
	});

	it("shows a member with every project all of them, also one created later, with their rights", async () => {
		const { hub, admin, member } = await hubWith(only("reports", "read"), "all");
		await newProject(hub, admin, "C");

		const list = await names(hub, member);

		expect(list.map((project) => [project.name, project.rights])).toEqual([
			["A", only("reports", "read")],
			["B", only("reports", "read")],
			["C", only("reports", "read")],
		]);
	});

	it("shows a member with chosen projects only theirs, each with its own rights", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		const a = await newProject(hub, admin, "A");
		const b = await newProject(hub, admin, "B");
		await newProject(hub, admin, "C");
		const member = await memberSignedIn(hub, {
			scope: "projects",
			projects: [
				{ projectId: a.id, rights: only("reports", "write") },
				{ projectId: b.id, rights: only("settings", "read") },
			],
		});

		const list = await names(hub, member);

		expect(list.map((project) => [project.name, project.rights])).toEqual([
			["A", only("reports", "write")],
			["B", only("settings", "read")],
		]);
	});

	it("shows the key only to those who can read the project's settings", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		const a = await newProject(hub, admin, "A");
		const b = await newProject(hub, admin, "B");
		const member = await memberSignedIn(hub, {
			scope: "projects",
			projects: [
				{ projectId: a.id, rights: only("reports", "write") },
				{ projectId: b.id, rights: only("settings", "read") },
			],
		});

		const [onA, onB] = await names(hub, member);

		expect(onA?.key).toBeNull();
		expect(onB?.key).toEqual(b.key);
	});

	it("hides a chosen project where every right is none", async () => {
		const { hub, member } = await hubWith(NONE);

		expect(await names(hub, member)).toEqual([]);
	});

	it("shows nothing to a member without any access", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		await newProject(hub, admin, "A");
		const member = await memberSignedIn(hub, null);

		expect(await names(hub, member)).toEqual([]);
	});
});

describe("GET /api/v1/projects/{id}", () => {
	it("answers a project the member can see", async () => {
		const { hub, member, a } = await hubWith(only("notifications", "read"));

		const response = await call(hub.app, "GET", `/api/v1/projects/${a.id}`, { session: member });

		expect(await json(response)).toMatchObject({
			status: 200,
			body: { id: a.id, rights: only("notifications", "read"), key: null, masking: null, widgetDisplay: null },
		});
	});

	it("answers the masking setting and the effective widget display with settings:read", async () => {
		const { hub, member, a } = await hubWith(only("settings", "read"));

		const response = await call(hub.app, "GET", `/api/v1/projects/${a.id}`, { session: member });

		expect((await json(response)).body.masking).toEqual(DEFAULT_MASKING);
		expect(
			(await json(await call(hub.app, "GET", `/api/v1/projects/${a.id}`, { session: member }))).body.widgetDisplay,
		).toEqual({
			display: DEFAULT_DISPLAY,
			appearance: DEFAULT_APPEARANCE,
		});
	});

	it("answers 404 for a project the member cannot see, as for one that does not exist", async () => {
		const { hub, member, b } = await hubWith(ALL);

		for (const id of [b.id, 999]) {
			const response = await call(hub.app, "GET", `/api/v1/projects/${id}`, { session: member });
			expect(await json(response)).toMatchObject({ status: 404, body: { code: "hub_not_found" } });
		}
	});
});

describe("PATCH /api/v1/projects/{id}", () => {
	it("lets settings:write rename, recolour, archive and unarchive", async () => {
		const { hub, member, a } = await hubWith(only("settings", "write"));
		const patch = (body: unknown) => call(hub.app, "PATCH", `/api/v1/projects/${a.id}`, { session: member, body });

		expect(await json(await patch({ name: "Renamed", color: "green" }))).toMatchObject({
			status: 200,
			body: { name: "Renamed", color: "green", archivedAt: null },
		});
		expect((await json(await patch({ archived: true }))).body.archivedAt).toEqual(expect.any(String));
		expect((await json(await patch({ archived: false }))).body.archivedAt).toBeNull();
	});

	it.each([
		[only("settings", "read"), "settings:read"],
		[{ reports: "write", settings: "none", notifications: "write" } as Rights, "other areas only"],
	])("answers 403 to %j (%s), changing nothing", async (rights) => {
		const { hub, member, a } = await hubWith(rights);

		const response = await call(hub.app, "PATCH", `/api/v1/projects/${a.id}`, {
			session: member,
			body: { name: "Mine", archived: true },
		});

		expect(await json(response)).toMatchObject({ status: 403, body: { code: "hub_forbidden" } });
		expect(hub.db.select().from(projects).where(eq(projects.id, a.id)).get()).toMatchObject({
			name: "A",
			archivedAt: null,
		});
	});

	it("answers 404 for a project the member cannot see", async () => {
		const { hub, member, b } = await hubWith(ALL);

		const response = await call(hub.app, "PATCH", `/api/v1/projects/${b.id}`, {
			session: member,
			body: { name: "Mine" },
		});

		expect(response.status).toBe(404);
	});

	it("lets settings:write change the masking setting, its words trimmed, lowercased and once each", async () => {
		const { hub, member, a } = await hubWith(only("settings", "write"));

		const response = await call(hub.app, "PATCH", `/api/v1/projects/${a.id}`, {
			session: member,
			body: { masking: { enabled: true, keys: [" Ticket ", "ticket", "API_KEY"] } },
		});

		expect(await json(response)).toMatchObject({
			status: 200,
			body: { name: "A", masking: { enabled: true, keys: ["ticket", "api_key"] } },
		});
		expect(hub.db.select().from(projects).where(eq(projects.id, a.id)).get()).toMatchObject({
			maskingEnabled: true,
			maskedParams: ["ticket", "api_key"],
		});
	});

	it("turns masking off, keeping the words", async () => {
		const { hub, admin, a } = await hubWith(ALL);

		const response = await call(hub.app, "PATCH", `/api/v1/projects/${a.id}`, {
			session: admin,
			body: { masking: { enabled: false, keys: ["token"] } },
		});

		expect((await json(response)).body.masking).toEqual({ enabled: false, keys: ["token"] });
	});

	it.each([
		[{ enabled: true, keys: [""] }, "an empty word"],
		[{ enabled: true, keys: ["a b"] }, "a word with a space"],
		[{ enabled: true, keys: ["a=b"] }, "a word with ="],
		[{ enabled: true, keys: ["x".repeat(limits.maskedParamLength + 1)] }, "a long word"],
		[{ enabled: true, keys: Array.from({ length: limits.maskedParams + 1 }, (_, i) => `w${i}`) }, "too many words"],
		[{ keys: ["token"] }, "no enabled"],
		[{ enabled: "yes", keys: [] }, "a string enabled"],
	])("refuses masking %j (%s), changing nothing", async (masking, _reason) => {
		const { hub, admin, a } = await hubWith(ALL);

		const response = await call(hub.app, "PATCH", `/api/v1/projects/${a.id}`, { session: admin, body: { masking } });

		expect(await json(response)).toMatchObject({ status: 400, body: { code: "hub_invalid_request" } });
		expect(hub.db.select().from(projects).where(eq(projects.id, a.id)).get()?.maskedParams).toEqual(
			DEFAULT_MASKING.keys,
		);
	});

	it("answers 403 to settings:read changing the masking setting, and 404 for a hidden project", async () => {
		const { hub, member, a, b } = await hubWith(only("settings", "read"));
		const masking = { enabled: false, keys: [] };

		const forbidden = await call(hub.app, "PATCH", `/api/v1/projects/${a.id}`, { session: member, body: { masking } });
		const hidden = await call(hub.app, "PATCH", `/api/v1/projects/${b.id}`, { session: member, body: { masking } });

		expect(await json(forbidden)).toMatchObject({ status: 403, body: { code: "hub_forbidden" } });
		expect(hidden.status).toBe(404);
		expect(hub.db.select().from(projects).where(eq(projects.id, a.id)).get()?.maskingEnabled).toBe(true);
	});

	it("refuses an empty change", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		const a = await newProject(hub, admin);

		const response = await call(hub.app, "PATCH", `/api/v1/projects/${a.id}`, { session: admin, body: {} });

		expect(await json(response)).toMatchObject({ status: 400, body: { code: "hub_invalid_request" } });
	});

	it("lets settings:write change the widget's display and appearance, merging and answering every effective value", async () => {
		const { hub, member, a } = await hubWith(only("settings", "write"));
		const patch = (widgetDisplay: unknown) =>
			call(hub.app, "PATCH", `/api/v1/projects/${a.id}`, { session: member, body: { widgetDisplay } });
		const stored = () => hub.db.select().from(projects).where(eq(projects.id, a.id)).get()?.widgetDisplay;

		await patch({ display: { mode: "hidden" }, appearance: { radius: 0, accentColor: "#0a0a0a" } });
		const response = await patch({ display: { linkName: "review" }, appearance: { radius: null } });

		expect(await json(response)).toMatchObject({
			status: 200,
			body: {
				widgetDisplay: {
					display: { ...DEFAULT_DISPLAY, mode: "hidden", linkName: "review" },
					appearance: { ...DEFAULT_APPEARANCE, accentColor: "#0A0A0A" },
				},
			},
		});
		expect(stored()).toEqual({
			display: { mode: "hidden", linkName: "review" },
			appearance: { accentColor: "#0A0A0A" },
		});

		await patch({ display: { mode: null, linkName: null }, appearance: { accentColor: null } });
		expect(stored()).toBeNull();
	});

	it("refuses a widget setting out of bounds, naming the field and changing nothing", async () => {
		const { hub, admin, a } = await hubWith(ALL);

		const response = await call(hub.app, "PATCH", `/api/v1/projects/${a.id}`, {
			session: admin,
			body: { name: "Renamed", widgetDisplay: { appearance: { buttonColor: "purple" } } },
		});

		expect(await json(response)).toMatchObject({
			status: 400,
			body: { code: "hub_invalid_request", message: expect.stringContaining("widgetDisplay.appearance.buttonColor") },
		});
		expect(hub.db.select().from(projects).where(eq(projects.id, a.id)).get()).toMatchObject({
			name: "A",
			widgetDisplay: null,
		});
	});

	it("answers 403 to settings:read changing the widget's display", async () => {
		const { hub, member, a } = await hubWith(only("settings", "read"));

		const response = await call(hub.app, "PATCH", `/api/v1/projects/${a.id}`, {
			session: member,
			body: { widgetDisplay: { display: { mode: "hidden" } } },
		});

		expect(await json(response)).toMatchObject({ status: 403, body: { code: "hub_forbidden" } });
		expect(hub.db.select().from(projects).where(eq(projects.id, a.id)).get()?.widgetDisplay).toBeNull();
	});
});

describe("DELETE /api/v1/projects/{id}", () => {
	it("lets an admin delete a project with its origins and access rows", async () => {
		const { hub, admin, a } = await hubWith(ALL);
		await call(hub.app, "POST", `/api/v1/projects/${a.id}/origins`, {
			session: admin,
			body: { origin: "https://example.com" },
		});

		const response = await call(hub.app, "DELETE", `/api/v1/projects/${a.id}`, { session: admin });

		expect(response.status).toBe(204);
		expect(hub.db.select().from(projectOrigins).all()).toEqual([]);
		expect(hub.db.select().from(memberAccess).all()).toEqual([]);
		expect((await call(hub.app, "GET", `/api/v1/projects/${a.id}`, { session: admin })).status).toBe(404);
	});

	it("deletes the project's reports with their screenshot files, and nothing of another project", async () => {
		const { hub, admin, a, b } = await hubWith(ALL);
		const withScreenshot = await addReport(hub, a.id, { screenshot: true });
		await addReport(hub, a.id);
		const other = await addReport(hub, b.id, { screenshot: true });

		const response = await call(hub.app, "DELETE", `/api/v1/projects/${a.id}`, { session: admin });

		expect(response.status).toBe(204);
		expect(hub.db.select({ id: reports.id }).from(reports).all()).toEqual([{ id: other }]);
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, withScreenshot))).toBe(false);
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, other))).toBe(true);
	});

	it("answers 403 to a member who sees the project, 404 to one who does not", async () => {
		const { hub, member, a, b } = await hubWith(ALL);

		expect((await call(hub.app, "DELETE", `/api/v1/projects/${a.id}`, { session: member })).status).toBe(403);
		expect((await call(hub.app, "DELETE", `/api/v1/projects/${b.id}`, { session: member })).status).toBe(404);
		expect(hub.db.select().from(projects).all()).toHaveLength(2);
	});

	it("answers 404 for a project that does not exist", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		expect((await call(hub.app, "DELETE", "/api/v1/projects/999", { session: admin })).status).toBe(404);
	});
});

describe("project origins", () => {
	const path = (id: number) => `/api/v1/projects/${id}/origins`;

	it("normalises an added origin and lists the project's origins", async () => {
		const { hub, member, a } = await hubWith(only("settings", "write"));

		const added = await call(hub.app, "POST", path(a.id), {
			session: member,
			body: { origin: " HTTPS://WWW.Example.com:443/ " },
		});
		await call(hub.app, "POST", path(a.id), { session: member, body: { origin: "http://localhost:5173" } });
		const listed = await call(hub.app, "GET", path(a.id), { session: member });

		expect(await json(added)).toEqual({ status: 201, body: { origins: ["https://www.example.com"] } });
		expect(await json(listed)).toEqual({
			status: 200,
			body: { origins: ["http://localhost:5173", "https://www.example.com"] },
		});
	});

	it("refuses the same origin twice, however it is written", async () => {
		const { hub, admin, a } = await hubWith(NONE);
		await call(hub.app, "POST", path(a.id), { session: admin, body: { origin: "https://example.com" } });

		const response = await call(hub.app, "POST", path(a.id), {
			session: admin,
			body: { origin: "https://EXAMPLE.com/" },
		});

		expect(await json(response)).toMatchObject({ status: 409, body: { code: "hub_origin_exists" } });
	});

	it("accepts the same origin on two projects", async () => {
		const { hub, admin, a, b } = await hubWith(NONE);
		await call(hub.app, "POST", path(a.id), { session: admin, body: { origin: "https://example.com" } });

		const response = await call(hub.app, "POST", path(b.id), {
			session: admin,
			body: { origin: "https://example.com" },
		});

		expect(response.status).toBe(201);
	});

	it.each([
		"https://example.com/shop",
		"https://*.example.com",
		"ftp://example.com",
		"https://example.com?x=1",
		"example.com",
	])("refuses %s", async (origin) => {
		const { hub, admin, a } = await hubWith(NONE);

		const response = await call(hub.app, "POST", path(a.id), { session: admin, body: { origin } });

		expect(await json(response)).toMatchObject({ status: 400, body: { code: "hub_origin_invalid" } });
	});

	it("removes an origin given in any spelling, and answers 404 for one that is not there", async () => {
		const { hub, member, a } = await hubWith(only("settings", "write"));
		await call(hub.app, "POST", path(a.id), { session: member, body: { origin: "https://example.com" } });
		const remove = (origin: string) =>
			call(hub.app, "DELETE", `${path(a.id)}?origin=${encodeURIComponent(origin)}`, { session: member });

		expect(await json(await remove("https://Example.com/"))).toEqual({ status: 200, body: { origins: [] } });
		expect(await json(await remove("https://example.com"))).toMatchObject({
			status: 404,
			body: { code: "hub_not_found" },
		});
		expect(await json(await remove("not an origin"))).toMatchObject({
			status: 400,
			body: { code: "hub_origin_invalid" },
		});
	});

	it("lets settings:read list but not change origins", async () => {
		const { hub, admin, member, a } = await hubWith(only("settings", "read"));
		await call(hub.app, "POST", path(a.id), { session: admin, body: { origin: "https://example.com" } });

		const listed = await call(hub.app, "GET", path(a.id), { session: member });
		const added = await call(hub.app, "POST", path(a.id), { session: member, body: { origin: "https://b.example" } });
		const removed = await call(hub.app, "DELETE", `${path(a.id)}?origin=https://example.com`, { session: member });

		expect(listed.status).toBe(200);
		expect(await json(added)).toMatchObject({ status: 403, body: { code: "hub_forbidden" } });
		expect(removed.status).toBe(403);
		expect(hub.db.select({ origin: projectOrigins.origin }).from(projectOrigins).all()).toEqual([
			{ origin: "https://example.com" },
		]);
	});

	it("answers 403 to a member without settings rights and 404 to one who cannot see the project", async () => {
		const { hub, member, a, b } = await hubWith(only("reports", "write"));

		expect((await call(hub.app, "GET", path(a.id), { session: member })).status).toBe(403);
		expect((await call(hub.app, "GET", path(b.id), { session: member })).status).toBe(404);
		expect(
			(await call(hub.app, "POST", path(b.id), { session: member, body: { origin: "https://example.com" } })).status,
		).toBe(404);
	});
});

describe("POST /api/v1/projects/{id}/key", () => {
	const START = new Date("2026-11-24T10:00:00Z");
	const DAY = 24 * 60 * 60 * 1000;

	it("replaces the key, keeping the old one valid for 24 hours", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(START);
		const { hub, member, a } = await hubWith(only("settings", "write"));

		const response = await call(hub.app, "POST", `/api/v1/projects/${a.id}/key`, { session: member });
		const { status, body } = await json(response);

		expect(status).toBe(200);
		expect(body.key.publicKey).not.toBe(a.key?.publicKey);
		expect(body.key).toEqual({
			publicKey: expect.stringMatching(/^pk_/),
			endpoint: `${HUB_URL}/api/v1/projects/${body.key.publicKey}/reports`,
			settingsUrl: `${HUB_URL}/api/v1/projects/${body.key.publicKey}/widget-settings`,
			widgetUrl: `${HUB_URL}/widget.js`,
			previousKeyExpiresAt: new Date(START.getTime() + DAY).toISOString(),
		});
	});

	const keysOf = (hub: Hub, id: number) =>
		hub.db
			.select({ previous: projects.previousPublicKey, until: projects.previousKeyExpiresAt })
			.from(projects)
			.where(eq(projects.id, id))
			.get();

	it("keeps the old key for 24 hours when asked explicitly too", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(START);
		const { hub, admin, a } = await hubWith(NONE);

		const response = await call(hub.app, "POST", `/api/v1/projects/${a.id}/key`, {
			session: admin,
			body: { grace: true },
		});

		expect((await json(response)).body.key.previousKeyExpiresAt).toBe(new Date(START.getTime() + DAY).toISOString());
		expect(keysOf(hub, a.id)).toEqual({ previous: a.key?.publicKey, until: new Date(START.getTime() + DAY) });
	});

	it("invalidates the old key at once without grace", async () => {
		const { hub, member, a } = await hubWith(only("settings", "write"));

		const response = await call(hub.app, "POST", `/api/v1/projects/${a.id}/key`, {
			session: member,
			body: { grace: false },
		});
		const { status, body } = await json(response);

		expect(status).toBe(200);
		expect(body.key.publicKey).not.toBe(a.key?.publicKey);
		expect(body.key.previousKeyExpiresAt).toBeNull();
		expect(keysOf(hub, a.id)).toEqual({ previous: null, until: null });
		expect(projectForPublicKey(hub.db, a.key?.publicKey ?? "")).toBeUndefined();
		expect(projectForPublicKey(hub.db, body.key.publicKey)?.id).toBe(a.id);
	});

	it("drops a key still in its grace when replacing without grace", async () => {
		const { hub, admin, a } = await hubWith(NONE);
		const first = await json(await call(hub.app, "POST", `/api/v1/projects/${a.id}/key`, { session: admin }));

		await call(hub.app, "POST", `/api/v1/projects/${a.id}/key`, { session: admin, body: { grace: false } });

		expect(keysOf(hub, a.id)).toEqual({ previous: null, until: null });
		expect(projectForPublicKey(hub.db, a.key?.publicKey ?? "")).toBeUndefined();
		expect(projectForPublicKey(hub.db, first.body.key.publicKey)).toBeUndefined();
	});

	it("refuses a grace that is not a boolean", async () => {
		const { hub, admin, a } = await hubWith(NONE);

		const response = await call(hub.app, "POST", `/api/v1/projects/${a.id}/key`, {
			session: admin,
			body: { grace: "no" },
		});

		expect(await json(response)).toMatchObject({ status: 400, body: { code: "hub_invalid_request" } });
		expect(keysOf(hub, a.id)).toEqual({ previous: null, until: null });
	});

	it("stops showing the grace once it is over", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(START);
		const { hub, admin, a } = await hubWith(NONE);
		await call(hub.app, "POST", `/api/v1/projects/${a.id}/key`, { session: admin });

		vi.setSystemTime(START.getTime() + DAY);
		const response = await call(hub.app, "GET", `/api/v1/projects/${a.id}`, { session: admin });

		expect((await json(response)).body.key.previousKeyExpiresAt).toBeNull();
	});

	it("answers 403 to settings:read and 404 to a member who cannot see the project", async () => {
		const { hub, member, a, b } = await hubWith(only("settings", "read"));

		expect((await call(hub.app, "POST", `/api/v1/projects/${a.id}/key`, { session: member })).status).toBe(403);
		expect((await call(hub.app, "POST", `/api/v1/projects/${b.id}/key`, { session: member })).status).toBe(404);
		expect(hub.db.select({ key: projects.publicKey }).from(projects).where(eq(projects.id, a.id)).get()).toEqual({
			key: a.key?.publicKey,
		});
	});
});

describe("GET /api/v1/projects/{id}/members", () => {
	const path = (id: number) => `/api/v1/projects/${id}/members`;
	const READ_SETTINGS = only("settings", "read");

	it("shows who holds a right on the project, admins first by name, with their rights there", async () => {
		const { hub, member, a, b } = await hubWith(READ_SETTINGS);
		await memberSignedIn(hub, { scope: "all", rights: only("reports", "write") }, "every@example.com");
		await memberSignedIn(hub, { scope: "projects", projects: [{ projectId: b.id, rights: ALL }] }, "b@example.com");
		await memberSignedIn(hub, { scope: "all", rights: NONE }, "nothing@example.com");
		const response = await call(hub.app, "GET", path(a.id), { session: member });

		expect(await json(response)).toEqual({
			status: 200,
			body: {
				members: [
					{ id: expect.any(String), name: "Ada Admin", email: "ada@example.com", role: "admin", rights: ALL },
					{
						id: expect.any(String),
						name: "Mia Member",
						email: "every@example.com",
						role: "member",
						rights: only("reports", "write"),
					},
					{
						id: expect.any(String),
						name: "Mia Member",
						email: "mia@example.com",
						role: "member",
						rights: READ_SETTINGS,
					},
				],
			},
		});
	});

	it("answers an admin too", async () => {
		const { hub, admin, b } = await hubWith(READ_SETTINGS);

		const response = await call(hub.app, "GET", path(b.id), { session: admin });

		expect(await json(response)).toMatchObject({ status: 200, body: { members: [{ email: "ada@example.com" }] } });
	});

	it("refuses a member who sees the project but not its settings (403), and hides the others (404)", async () => {
		const { hub, member, a, b } = await hubWith(only("reports", "write"));

		expect(await json(await call(hub.app, "GET", path(a.id), { session: member }))).toMatchObject({
			status: 403,
			body: { code: "hub_forbidden" },
		});
		expect(await json(await call(hub.app, "GET", path(b.id), { session: member }))).toMatchObject({
			status: 404,
			body: { code: "hub_not_found" },
		});
		expect((await call(hub.app, "GET", path(b.id + 100), { session: member })).status).toBe(404);
	});
});

describe("the projects API in OpenAPI", () => {
	it("declares every route", async () => {
		const hub = testApp();

		const { paths } = (await (await call(hub.app, "GET", "/api/v1/openapi.json")).json()) as {
			paths: Record<string, Record<string, unknown>>;
		};

		expect(Object.keys(paths["/api/v1/projects"] ?? {})).toEqual(["get", "post"]);
		expect(Object.keys(paths["/api/v1/projects/{id}"] ?? {})).toEqual(["get", "patch", "delete"]);
		expect(Object.keys(paths["/api/v1/projects/{id}/origins"] ?? {})).toEqual(["get", "post", "delete"]);
		expect(Object.keys(paths["/api/v1/projects/{id}/key"] ?? {})).toEqual(["post"]);
		expect(Object.keys(paths["/api/v1/projects/{id}/members"] ?? {})).toEqual(["get"]);
		expect(paths["/api/v1/projects/{id}/key"]?.post).toMatchObject({
			requestBody: {
				required: false,
				content: {
					"application/json": { schema: { properties: { grace: { type: "boolean", default: true } } } },
				},
			},
		});
	});
});
