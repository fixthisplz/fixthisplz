import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { reports, user } from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import { legacyScreenshotPath, screenshotSealer, sealedScreenshotPath } from "../src/server/screenshots.js";
import type { Rights } from "../src/shared/access.js";
import { reportSummarySchema } from "../src/shared/reports.js";
import { ADMIN, call, memberSignedIn, signedIn, type TestSession, testApp } from "./helpers.js";
import { addReport, CONTEXT, jpeg } from "./report-fixtures.js";

type Hub = ReturnType<typeof testApp>;

const NONE: Rights = { reports: "none", settings: "none", notifications: "none" };
const only = (area: keyof Rights, level: Rights[keyof Rights]): Rights => ({ ...NONE, [area]: level });
const EMAIL = "Claire.Dupont@example.fr";

/** An admin, projects A and B with one report each (A's with an e-mail and a screenshot), and a member on A only. */
async function hubWith(rights: Rights) {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const a = createProject(hub.db, { name: "A", color: "purple" });
	const b = createProject(hub.db, { name: "B", color: "green" });
	const inA = await addReport(hub, a.id, { reporterEmail: EMAIL, screenshot: true });
	const inB = await addReport(hub, b.id);
	const member = await memberSignedIn(hub, { scope: "projects", projects: [{ projectId: a.id, rights }] });
	return { hub, admin, member, a, b, inA, inB };
}

const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const get = (hub: Hub, path: string, session?: TestSession) => call(hub.app, "GET", path, { session });
const statusOf = (hub: Hub, id: number) =>
	hub.db.select({ status: reports.status }).from(reports).where(eq(reports.id, id)).get()?.status;

describe("signed out", () => {
	it("answers 401 on every reports and tracker route", async () => {
		const { hub, inA } = await hubWith(only("reports", "write"));

		for (const [method, path] of [
			["GET", "/api/v1/reports"],
			["GET", "/api/v1/reports.csv"],
			["GET", "/api/v1/reports/unread"],
			["GET", `/api/v1/reports/${inA}`],
			["GET", `/api/v1/reports/${inA}/screenshot.jpg`],
			["GET", `/api/v1/reports/${inA}/activity`],
			["POST", `/api/v1/reports/${inA}/seen`],
			["PATCH", `/api/v1/reports/${inA}`],
			["PUT", `/api/v1/reports/${inA}/position`],
			["GET", "/api/v1/statuses"],
			["GET", "/api/v1/priorities"],
		] as const) {
			const body = method === "PATCH" ? { status: "fixed" } : method === "PUT" ? { after: null } : undefined;
			const { status, body: answer } = await json(await call(hub.app, method, path, { body }));
			expect([method, path, status, answer.code]).toEqual([method, path, 401, "hub_unauthenticated"]);
		}
	});
});

describe("GET /api/v1/reports", () => {
	it("lists the reports of every project for an admin, newest first", async () => {
		const { hub, admin, a, b, inA, inB } = await hubWith(only("reports", "read"));

		const { status, body } = await json(await get(hub, "/api/v1/reports", admin));

		expect(status).toBe(200);
		expect(body).toEqual({
			reports: [
				expect.objectContaining({ id: inB, projectId: b.id, number: 1, hasScreenshot: false }),
				{
					id: inA,
					projectId: a.id,
					number: 1,
					excerpt: "The pay button does nothing.",
					pageUrl: CONTEXT.url,
					status: "new",
					priority: "normal",
					createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
					hasScreenshot: true,
					assignee: null,
				},
			],
			nextCursor: null,
		});
	});

	it.each([
		["reports: read", only("reports", "read"), true],
		["reports: write", only("reports", "write"), true],
		["settings: write", only("settings", "write"), false],
		["notifications: write", only("notifications", "write"), false],
	])("keeps a member with %s on A to the projects where they read reports", async (_rights, rights, readsA) => {
		const { hub, member, inA } = await hubWith(rights);

		const { body } = await json(await get(hub, "/api/v1/reports", member));

		expect(body.reports.map((row: { id: number }) => row.id)).toEqual(readsA ? [inA] : []);
	});

	it("filters by project, several statuses, priority, inbox and date, and sorts", async () => {
		const { hub, admin, a, inA, inB } = await hubWith(only("reports", "read"));
		await call(hub.app, "PATCH", `/api/v1/reports/${inB}`, {
			session: admin,
			body: { status: "fixed", priority: "high" },
		});
		const ids = async (query: string) =>
			(await json(await get(hub, `/api/v1/reports?${query}`, admin))).body.reports.map((row: { id: number }) => row.id);

		expect(await ids(`project=${a.id}`)).toEqual([inA]);
		expect(await ids("status=fixed")).toEqual([inB]);
		expect(await ids("status=fixed&status=new")).toEqual([inB, inA]);
		expect(await ids("priority=high")).toEqual([inB]);
		expect(await ids("inbox=true")).toEqual([inA]);
		expect(await ids("inbox=false")).toEqual([inB, inA]);
		expect(await ids("sort=oldest")).toEqual([inA, inB]);
		expect(await ids("sort=priority")).toEqual([inB, inA]);
		expect(await ids("from=2000-01-01T00:00:00Z&to=2000-01-02T00:00:00Z")).toEqual([]);
		expect(await ids("from=2000-01-01T00:00:00Z")).toEqual([inB, inA]);
	});

	it("filters by one project's status or priority with `{projectId}:{key}`, and sorts in board order", async () => {
		const { hub, admin, a, b, inA, inB } = await hubWith(only("reports", "read"));
		await call(hub.app, "PATCH", `/api/v1/reports/${inA}`, { session: admin, body: { status: "fixed" } });
		await call(hub.app, "PATCH", `/api/v1/reports/${inB}`, {
			session: admin,
			body: { status: "fixed", priority: "high" },
		});
		const ids = async (query: string) =>
			(await json(await get(hub, `/api/v1/reports?${query}`, admin))).body.reports.map((row: { id: number }) => row.id);

		expect(await ids("status=fixed")).toEqual([inB, inA]);
		expect(await ids(`status=${a.id}:fixed`)).toEqual([inA]);
		expect(await ids(`status=${b.id}:fixed&status=${a.id}:new`)).toEqual([inB]);
		expect(await ids(`priority=${b.id}:high`)).toEqual([inB]);
		expect(await ids(`priority=${a.id}:high`)).toEqual([]);
		expect(await ids(`project=${a.id}&status=fixed&sort=board`)).toEqual([inA]);
	});

	it("filters by assignee, or keeps the unassigned reports with none, in the list and the export", async () => {
		const { hub, admin, inA, inB } = await hubWith(only("reports", "read"));
		const adminId = hub.db.select({ id: user.id }).from(user).where(eq(user.email, ADMIN.email)).get()?.id;
		await call(hub.app, "PATCH", `/api/v1/reports/${inB}`, { session: admin, body: { assigneeId: adminId } });
		const ids = async (query: string) =>
			(await json(await get(hub, `/api/v1/reports?${query}`, admin))).body.reports.map((row: { id: number }) => row.id);
		const exported = await get(hub, `/api/v1/reports.csv?assignee=${adminId}`, admin);

		expect(await ids(`assignee=${adminId}`)).toEqual([inB]);
		expect(await ids("assignee=none")).toEqual([inA]);
		expect(await ids("assignee=someone-else")).toEqual([]);
		expect((await exported.text()).trim().split("\r\n")).toHaveLength(2);
	});

	it("pages with the cursor it answers, at most 50 a page", async () => {
		const { hub, admin, inA, inB } = await hubWith(only("reports", "read"));

		const first = await json(await get(hub, "/api/v1/reports?limit=1", admin));
		const second = await json(
			await get(hub, `/api/v1/reports?limit=1&cursor=${encodeURIComponent(first.body.nextCursor)}`, admin),
		);
		const tooMany = await json(await get(hub, "/api/v1/reports?limit=51", admin));

		expect(first.body.reports.map((row: { id: number }) => row.id)).toEqual([inB]);
		expect(second.body).toEqual({ reports: [expect.objectContaining({ id: inA })], nextCursor: null });
		expect(tooMany).toEqual({ status: 400, body: { code: "hub_invalid_request", message: expect.any(String) } });
	});

	it("refuses an invalid filter or cursor", async () => {
		const { hub, admin } = await hubWith(only("reports", "read"));
		const first = await json(await get(hub, "/api/v1/reports?limit=1", admin));

		for (const query of [
			"sort=sideways",
			"from=yesterday",
			"project=abc",
			"cursor=nonsense",
			`sort=priority&cursor=${encodeURIComponent(first.body.nextCursor)}`,
		]) {
			const { status, body } = await json(await get(hub, `/api/v1/reports?${query}`, admin));
			expect([query, status, body.code]).toEqual([query, 400, "hub_invalid_request"]);
		}
	});
});

describe("GET /api/v1/reports?q=", () => {
	/** `hubWith()` plus three reports to search: two in A, one in B. */
	async function searchable(rights: Rights) {
		const base = await hubWith(rights);
		const { hub, a, b } = base;
		const screen = await addReport(hub, a.id, { description: "L'écran de paiement reste blanc" });
		const logo = await addReport(hub, a.id, { description: "Blurry logo on the payment page" });
		const other = await addReport(hub, b.id, { description: "Payment refused twice" });
		return { ...base, screen, logo, other };
	}
	const ids = async (hub: Hub, session: TestSession, query: string) => {
		const { status, body } = await json(await get(hub, `/api/v1/reports?${query}`, session));
		expect([query, status]).toEqual([query, 200]);
		return body.reports.map((row: { id: number }) => row.id);
	};

	it("finds every word in the description or the page, accents aside, the last one as a prefix", async () => {
		const { hub, admin, inA, inB, screen, logo, other } = await searchable(only("reports", "read"));

		expect(await ids(hub, admin, "q=ecran")).toEqual([screen]);
		expect(await ids(hub, admin, "q=paym")).toEqual([other, logo]);
		expect(await ids(hub, admin, "q=blurry%20paym")).toEqual([logo]);
		expect(await ids(hub, admin, "q=button%20cart")).toEqual([inB, inA]);
		expect(await ids(hub, admin, "q=checkout")).toEqual([]);
		expect(await ids(hub, admin, "q=%20%20")).toHaveLength(5);
	});

	it("never fails on FTS5 syntax: quotes, operators and stars are only separators", async () => {
		const { hub, admin, logo } = await searchable(only("reports", "read"));

		for (const q of ['"', "blurry OR", "NEAR(blurry", "*", "logo -", "col:logo", "^logo\u0000"]) {
			await ids(hub, admin, `q=${encodeURIComponent(q)}`);
		}
		expect(await ids(hub, admin, `q=${encodeURIComponent('"blurry" (logo*')}`)).toEqual([logo]);
	});

	it("searches together with the filters, the sort and the pages", async () => {
		const { hub, admin, a, inA, screen, logo } = await searchable(only("reports", "read"));
		await call(hub.app, "PATCH", `/api/v1/reports/${logo}`, { session: admin, body: { status: "fixed" } });
		const inShop = `q=pa&project=${a.id}`;

		expect(await ids(hub, admin, inShop)).toEqual([logo, screen, inA]);
		expect(await ids(hub, admin, `${inShop}&status=fixed`)).toEqual([logo]);
		expect(await ids(hub, admin, `${inShop}&inbox=true&sort=oldest`)).toEqual([inA, screen]);
		const first = await json(await get(hub, `/api/v1/reports?${inShop}&sort=oldest&limit=2`, admin));
		expect(first.body.reports.map((row: { id: number }) => row.id)).toEqual([inA, screen]);
		const cursor = encodeURIComponent(first.body.nextCursor);
		expect(await ids(hub, admin, `${inShop}&sort=oldest&limit=2&cursor=${cursor}`)).toEqual([logo]);
	});

	it("searches only the projects where the caller reads reports", async () => {
		const { hub, member, inA, screen, logo } = await searchable(only("reports", "read"));

		expect(await ids(hub, member, "q=payment")).toEqual([logo]);
		expect(await ids(hub, member, "q=pa")).toEqual([logo, screen, inA]);
	});

	it("refuses a search longer than 200 characters", async () => {
		const { hub, admin } = await hubWith(only("reports", "read"));

		const { status, body } = await json(await get(hub, `/api/v1/reports?q=${"a".repeat(201)}`, admin));

		expect([status, body.code]).toEqual([400, "hub_invalid_request"]);
	});
});

describe("GET /api/v1/reports.csv", () => {
	const HEADER = '"project";"number";"created_at";"status";"priority";"assignee";"description";"page_url"';
	const BOM = "\uFEFF";
	/** The file's lines, without the byte order mark and the CRLF that ends the last one. */
	const linesOf = async (hub: Hub, session: TestSession, query = "") => {
		const response = await get(hub, `/api/v1/reports.csv${query}`, session);
		expect(response.status).toBe(200);
		// `response.text()` would drop the byte order mark.
		const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer());
		expect(text.startsWith(BOM) && text.endsWith("\r\n")).toBe(true);
		return text.slice(BOM.length, -2).split("\r\n");
	};
	const line = (...cells: string[]) => cells.map((cell) => `"${cell}"`).join(";");

	it("answers every report the caller reads as a dated UTF-8 attachment, never with the reporter's e-mail", async () => {
		const { hub, admin, inA, inB } = await hubWith(only("reports", "read"));
		const adminId = hub.db.select({ id: user.id }).from(user).where(eq(user.email, "ada@example.com")).get()?.id;
		await call(hub.app, "PATCH", `/api/v1/reports/${inA}`, {
			session: admin,
			body: { status: "confirmed", priority: "high", assigneeId: adminId },
		});
		const created = (id: number) =>
			hub.db.select({ at: reports.createdAt }).from(reports).where(eq(reports.id, id)).get()?.at.toISOString() ?? "";

		const response = await get(hub, "/api/v1/reports.csv", admin);
		const bytes = new Uint8Array(await response.clone().arrayBuffer());

		expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
		expect(response.headers.get("content-disposition")).toBe(
			`attachment; filename="fixthisplz-reports-${new Date().toISOString().slice(0, 10)}.csv"`,
		);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		const text = await response.text();
		expect(text.toLowerCase()).not.toContain(EMAIL.toLowerCase());
		expect(await linesOf(hub, admin)).toEqual([
			HEADER,
			line("B", "1", created(inB), "new", "normal", "", "The pay button does nothing.", CONTEXT.url),
			line("A", "1", created(inA), "confirmed", "high", "Ada Admin", "The pay button does nothing.", CONTEXT.url),
		]);
	});

	it("quotes every field and defuses a value a spreadsheet would run as a formula", async () => {
		const { hub, admin, a } = await hubWith(only("reports", "read"));
		await addReport(hub, a.id, { description: '=HYPERLINK("https://evil.example"; "Click")\r\nsecond; line' });

		const lines = await linesOf(hub, admin, `?project=${a.id}`);

		// The description's own line break stays inside its quotes; the lines split there too.
		expect(lines.slice(1, 3)).toEqual([
			expect.stringMatching(/;"'=HYPERLINK\(""https:\/\/evil\.example""; ""Click""\)$/),
			`second; line";"${CONTEXT.url}"`,
		]);
	});

	it("keeps the list's filters, search and sort, with every matching report and no pages", async () => {
		const { hub, admin, a, b, inB } = await hubWith(only("reports", "read"));
		await call(hub.app, "PATCH", `/api/v1/reports/${inB}`, { session: admin, body: { status: "fixed" } });
		for (let index = 0; index < 55; index += 1) await addReport(hub, a.id, { description: `Bulk report ${index}` });
		const numbers = async (query: string) =>
			(await linesOf(hub, admin, query)).slice(1).map((row) => row.split(";")[1]);

		expect(await numbers("?q=bulk")).toHaveLength(55);
		expect(await numbers("?q=bulk%2054")).toEqual(['"56"']);
		expect(await numbers("?q=pay&sort=oldest")).toEqual(['"1"', '"1"']);
		expect(await numbers("?status=fixed")).toEqual(['"1"']);
		expect((await linesOf(hub, admin, "?status=fixed"))[1]).toMatch(/^"B";/);
		expect(await numbers(`?status=${a.id}:fixed`)).toEqual([]);
		expect(await numbers(`?status=${b.id}:fixed&priority=${b.id}:normal`)).toEqual(['"1"']);
		expect(await numbers(`?project=${a.id}&inbox=true&q=pay`)).toEqual(['"1"']);
	});

	it("answers only the header to a member without reports: read, and keeps others to their projects", async () => {
		const reader = await hubWith(only("reports", "read"));
		const configurer = await hubWith(only("settings", "write"));

		expect((await linesOf(reader.hub, reader.member)).map((row) => row.split(";")[0])).toEqual(['"project"', '"A"']);
		expect(await linesOf(reader.hub, reader.member, `?project=${reader.b.id}`)).toEqual([HEADER]);
		expect(await linesOf(configurer.hub, configurer.member)).toEqual([HEADER]);
	});

	it("refuses an invalid filter", async () => {
		const { hub, admin } = await hubWith(only("reports", "read"));

		for (const query of ["sort=sideways", "from=yesterday", `q=${"a".repeat(201)}`]) {
			const { status, body } = await json(await get(hub, `/api/v1/reports.csv?${query}`, admin));
			expect([query, status, body.code]).toEqual([query, 400, "hub_invalid_request"]);
		}
	});
});

describe("GET /api/v1/reports/unread", () => {
	it("counts the new reports the caller can read", async () => {
		const { hub, admin, member, inA } = await hubWith(only("reports", "read"));

		expect(await json(await get(hub, "/api/v1/reports/unread", admin))).toEqual({ status: 200, body: { count: 2 } });
		expect((await json(await get(hub, "/api/v1/reports/unread", member))).body).toEqual({ count: 1 });
		await call(hub.app, "POST", `/api/v1/reports/${inA}/seen`, { session: member });
		expect((await json(await get(hub, "/api/v1/reports/unread", member))).body).toEqual({ count: 0 });
	});
});

describe("GET /api/v1/reports/{id}", () => {
	it("answers the full report with its context and the reporter's e-mail to a reader, leaving it new", async () => {
		const { hub, member, a, inA } = await hubWith(only("reports", "read"));

		const { status, body } = await json(await get(hub, `/api/v1/reports/${inA}`, member));

		expect(status).toBe(200);
		expect(body).toEqual({
			id: inA,
			projectId: a.id,
			number: 1,
			createdAt: expect.any(String),
			description: "The pay button does nothing.",
			pageUrl: CONTEXT.url,
			context: CONTEXT,
			hasScreenshot: true,
			reporterEmail: EMAIL,
			status: "new",
			priority: "normal",
			assigneeId: null,
			seenAt: null,
			statusChangedAt: null,
			doneAt: null,
			screenshotRemovedAt: null,
			reporterEmailRemovedAt: null,
			anonymisedAt: null,
			screenshotMissing: false,
		});
		expect(statusOf(hub, inA)).toBe("new");
	});

	it("tells what retention removed, and a screenshot whose file is gone", async () => {
		const { hub, admin, member, inA, inB } = await hubWith(only("reports", "read"));
		const removedAt = new Date("2026-11-20T03:00:00.000Z");
		hub.db
			.update(reports)
			.set({ reporterEmailEnc: null, reporterEmailHash: null, reporterEmailRemovedAt: removedAt })
			.where(eq(reports.id, inA))
			.run();
		rmSync(sealedScreenshotPath(hub.config.dataDir, inA));
		hub.db.update(reports).set({ screenshotRemovedAt: removedAt }).where(eq(reports.id, inB)).run();

		expect((await json(await get(hub, `/api/v1/reports/${inA}`, member))).body).toMatchObject({
			reporterEmail: null,
			reporterEmailRemovedAt: removedAt.toISOString(),
			hasScreenshot: true,
			screenshotMissing: true,
		});
		expect((await json(await get(hub, `/api/v1/reports/${inB}`, admin))).body).toMatchObject({
			screenshotRemovedAt: removedAt.toISOString(),
			screenshotMissing: false,
		});
	});

	it("answers 404 for a report the caller cannot read, as for one that does not exist", async () => {
		const { hub, member, inA, inB } = await hubWith(only("settings", "write"));

		for (const id of [inA, inB, 999]) {
			const { status, body } = await json(await get(hub, `/api/v1/reports/${id}`, member));
			expect([id, status, body.code]).toEqual([id, 404, "hub_not_found"]);
		}
	});

	it("answers null for a report sent without an e-mail", async () => {
		const { hub, admin, inB } = await hubWith(only("reports", "read"));

		expect((await json(await get(hub, `/api/v1/reports/${inB}`, admin))).body).toMatchObject({
			reporterEmail: null,
		});
	});
});

describe("POST /api/v1/reports/{id}/seen", () => {
	it("makes a new report seen once, for any reader, and answers the report", async () => {
		const { hub, member, inA } = await hubWith(only("reports", "read"));

		const first = await json(await call(hub.app, "POST", `/api/v1/reports/${inA}/seen`, { session: member }));
		const again = await json(await call(hub.app, "POST", `/api/v1/reports/${inA}/seen`, { session: member }));
		const activity = await json(await get(hub, `/api/v1/reports/${inA}/activity`, member));

		expect(first).toEqual({
			status: 200,
			body: expect.objectContaining({ id: inA, status: "seen", seenAt: expect.any(String) }),
		});
		expect(again.body).toEqual(first.body);
		expect(activity.body.activity.map((entry: { kind: string }) => entry.kind)).toEqual(["created", "status"]);
	});

	it("answers 404 for a report the caller cannot read", async () => {
		const { hub, member, inA, inB } = await hubWith(only("settings", "write"));

		for (const id of [inA, inB]) {
			const response = await call(hub.app, "POST", `/api/v1/reports/${id}/seen`, { session: member });
			expect(response.status).toBe(404);
			expect(statusOf(hub, id)).toBe("new");
		}
	});

	it("needs the session's CSRF token, like every dashboard write", async () => {
		const { hub, member, inA } = await hubWith(only("reports", "read"));

		const response = await call(hub.app, "POST", `/api/v1/reports/${inA}/seen`, { session: member, csrfToken: null });

		expect((await json(response)).body.code).toBe("hub_csrf_invalid");
		expect(statusOf(hub, inA)).toBe("new");
	});
});

describe("PATCH /api/v1/reports/{id}", () => {
	it("changes the status and the priority for reports: write, answering the report", async () => {
		const { hub, member, inA } = await hubWith(only("reports", "write"));

		const { status, body } = await json(
			await call(hub.app, "PATCH", `/api/v1/reports/${inA}`, {
				session: member,
				body: { status: "fixed", priority: "critical" },
			}),
		);

		expect(status).toBe(200);
		expect(body).toMatchObject({ id: inA, status: "fixed", priority: "critical", doneAt: expect.any(String) });
	});

	it("refuses a status or priority of another project, changing nothing", async () => {
		const { hub, admin, b, inA } = await hubWith(only("reports", "write"));
		const base = `/api/v1/projects/${b.id}`;
		await call(hub.app, "POST", `${base}/statuses`, { session: admin, body: { label: "Blocked", color: "red" } });
		await call(hub.app, "POST", `${base}/priorities`, { session: admin, body: { label: "Urgent", color: "red" } });

		for (const body of [{ status: "blocked" }, { priority: "urgent" }]) {
			const answer = await json(await call(hub.app, "PATCH", `/api/v1/reports/${inA}`, { session: admin, body }));
			expect([body, answer.status, answer.body.code]).toEqual([body, 400, "hub_invalid_request"]);
		}
		expect(statusOf(hub, inA)).toBe("new");
	});

	it("answers 403 to a reader and 404 to someone who cannot read the reports", async () => {
		for (const [rights, expected] of [
			[only("reports", "read"), 403],
			[only("settings", "write"), 404],
		] as const) {
			const { hub, member, inA, inB } = await hubWith(rights);

			const onA = await call(hub.app, "PATCH", `/api/v1/reports/${inA}`, {
				session: member,
				body: { status: "fixed" },
			});
			const onB = await call(hub.app, "PATCH", `/api/v1/reports/${inB}`, {
				session: member,
				body: { status: "fixed" },
			});

			expect([onA.status, onB.status]).toEqual([expected, 404]);
			expect([statusOf(hub, inA), statusOf(hub, inB)]).toEqual(["new", "new"]);
		}
	});

	it("refuses an empty change, an unknown status or priority, and other fields", async () => {
		const { hub, admin, inA } = await hubWith(only("reports", "write"));

		for (const body of [{}, { status: "closed" }, { priority: "urgent" }, { assigneeId: "someone" }]) {
			const answer = await json(await call(hub.app, "PATCH", `/api/v1/reports/${inA}`, { session: admin, body }));
			expect([body, answer.status, answer.body.code]).toEqual([body, 400, "hub_invalid_request"]);
		}
		expect(statusOf(hub, inA)).toBe("new");
	});
});

describe("GET /api/v1/reports/{id}/activity", () => {
	it("lists the history oldest first, with each author's name or none", async () => {
		const { hub, admin, member, inA } = await hubWith(only("reports", "write"));
		await call(hub.app, "PATCH", `/api/v1/reports/${inA}`, { session: admin, body: { status: "confirmed" } });
		await call(hub.app, "PATCH", `/api/v1/reports/${inA}`, { session: member, body: { priority: "high" } });
		const mia = hub.db.select().from(user).where(eq(user.email, "mia@example.com")).get();
		if (!mia) throw new Error("No member");

		const before = await json(await get(hub, `/api/v1/reports/${inA}/activity`, member));
		hub.db.delete(user).where(eq(user.id, mia.id)).run();
		const after = await json(await get(hub, `/api/v1/reports/${inA}/activity`, admin));

		expect(before).toEqual({
			status: 200,
			body: {
				activity: [
					{
						id: expect.any(Number),
						at: expect.any(String),
						kind: "created",
						user: null,
						fromValue: null,
						toValue: null,
						body: null,
						editedAt: null,
						mentions: [],
					},
					expect.objectContaining({
						kind: "status",
						user: { id: expect.any(String), name: "Ada Admin" },
						fromValue: "new",
						toValue: "confirmed",
					}),
					expect.objectContaining({
						kind: "priority",
						user: { id: mia.id, name: "Mia Member" },
						fromValue: "normal",
						toValue: "high",
					}),
				],
			},
		});
		expect(after.body.activity[2]).toEqual(expect.objectContaining({ kind: "priority", user: null }));
	});

	it("answers 404 for a report the caller cannot read", async () => {
		const { hub, member, inA } = await hubWith(only("settings", "read"));

		expect((await get(hub, `/api/v1/reports/${inA}/activity`, member)).status).toBe(404);
	});
});

describe("GET /api/v1/reports/{id}/screenshot.jpg", () => {
	it("serves the screenshot privately to a reader", async () => {
		const { hub, member, inA } = await hubWith(only("reports", "read"));

		const response = await get(hub, `/api/v1/reports/${inA}/screenshot.jpg`, member);

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("image/jpeg");
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(jpeg(640, 480));
	});

	it("serves a screenshot stored in clear before step 6 as well", async () => {
		const { hub, member, inA } = await hubWith(only("reports", "read"));
		const sealed = sealedScreenshotPath(hub.config.dataDir, inA);
		const legacy = legacyScreenshotPath(hub.config.dataDir, inA);
		writeFileSync(legacy, screenshotSealer(hub.config).openBytes(readFileSync(sealed)));
		rmSync(sealed);

		const response = await get(hub, `/api/v1/reports/${inA}/screenshot.jpg`, member);

		expect(response.status).toBe(200);
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(jpeg(640, 480));
	});

	it("answers 404 without a screenshot or without the right to read the reports", async () => {
		const { hub, admin, member, inA, inB } = await hubWith(only("settings", "write"));

		expect((await get(hub, `/api/v1/reports/${inB}/screenshot.jpg`, admin)).status).toBe(404);
		expect((await get(hub, `/api/v1/reports/${inA}/screenshot.jpg`, member)).status).toBe(404);
	});
});

describe("GET /api/v1/statuses and /api/v1/priorities", () => {
	it("answer the lists of the projects where the caller reads reports, each entry with its project", async () => {
		const { hub, member, a } = await hubWith(only("reports", "read"));

		const statuses = await json(await get(hub, "/api/v1/statuses", member));
		const priorities = await json(await get(hub, "/api/v1/priorities", member));

		expect(statuses.status).toBe(200);
		expect(statuses.body.statuses.map((row: { projectId: number; key: string }) => [row.projectId, row.key])).toEqual(
			["new", "seen", "confirmed", "in_progress", "fixed", "wont_fix", "duplicate"].map((key) => [a.id, key]),
		);
		expect(statuses.body.statuses).toContainEqual(
			expect.objectContaining({ projectId: a.id, key: "fixed", isDone: true, isResolved: true }),
		);
		expect(priorities.body.priorities).toContainEqual({
			projectId: a.id,
			key: "normal",
			label: null,
			color: "grey",
			position: 1,
			isDefault: true,
		});
		expect(priorities.body.priorities).toHaveLength(4);
	});

	it("answer empty lists to someone who reads no project's reports", async () => {
		const { hub, member } = await hubWith(only("settings", "write"));

		expect((await json(await get(hub, "/api/v1/statuses", member))).body).toEqual({ statuses: [] });
		expect((await json(await get(hub, "/api/v1/priorities", member))).body).toEqual({ priorities: [] });
	});
});

describe("PUT /api/v1/reports/{id}/position", () => {
	const column = async (hub: Hub, session: TestSession, projectId: number, status = "new") =>
		(
			await json(await get(hub, `/api/v1/reports?project=${projectId}&status=${status}&sort=board`, session))
		).body.reports.map((row: { id: number }) => row.id);
	const move = (hub: Hub, session: TestSession, id: number, after: unknown, status?: unknown) =>
		call(hub.app, "PUT", `/api/v1/reports/${id}/position`, {
			session,
			body: status === undefined ? { after } : { after, status },
		});
	/** Two reports of A confirmed, `first` above `second`, beside the fixture's `inA` still new. */
	async function withConfirmed(rights: Rights) {
		const setup = await hubWith(rights);
		const { hub, admin, a } = setup;
		const second = await addReport(hub, a.id);
		const first = await addReport(hub, a.id);
		for (const id of [second, first]) {
			await call(hub.app, "PATCH", `/api/v1/reports/${id}`, { session: admin, body: { status: "confirmed" } });
		}
		return { ...setup, first, second };
	}

	it("moves a card to the top or right after another one of its column (reports: write)", async () => {
		const { hub, member, a, inA } = await hubWith(only("reports", "write"));
		const second = await addReport(hub, a.id);
		const third = await addReport(hub, a.id);

		const toTop = await move(hub, member, inA, null);
		const top = await column(hub, member, a.id);
		const afterSecond = await move(hub, member, third, second);

		expect([toTop.status, afterSecond.status]).toEqual([204, 204]);
		expect(top).toEqual([inA, third, second]);
		expect(await column(hub, member, a.id)).toEqual([inA, second, third]);
	});

	it("refuses a card of another column or project, the card itself, a missing one and a bad body", async () => {
		const { hub, admin, a, inA, inB } = await hubWith(only("reports", "write"));
		const confirmed = await addReport(hub, a.id);
		await call(hub.app, "PATCH", `/api/v1/reports/${confirmed}`, { session: admin, body: { status: "confirmed" } });

		for (const after of [inB, confirmed, inA, 999, "x", 0]) {
			const { status, body } = await json(await move(hub, admin, inA, after));
			expect([after, status, body.code]).toEqual([after, 400, "hub_invalid_request"]);
		}
	});

	it("answers 403 to a reader and 404 to someone who cannot read the report", async () => {
		const { hub, member, inA, inB } = await hubWith(only("reports", "read"));

		expect((await move(hub, member, inA, null)).status).toBe(403);
		expect((await move(hub, member, inB, null)).status).toBe(404);
		expect((await move(hub, member, 999, null)).status).toBe(404);
	});

	it("moves a card to another column right after a card there, with its status change in the history", async () => {
		const { hub, member, a, inA, first, second } = await withConfirmed(only("reports", "write"));

		const response = await move(hub, member, inA, first, "confirmed");

		expect(response.status).toBe(204);
		expect(await column(hub, member, a.id, "confirmed")).toEqual([first, inA, second]);
		const history = (await json(await get(hub, `/api/v1/reports/${inA}/activity`, member))).body;
		expect(JSON.stringify(history)).toContain('"kind":"status"');
		expect(statusOf(hub, inA)).toBe("confirmed");
	});

	it("moves a card to the top of another column", async () => {
		const { hub, member, a, inA, first, second } = await withConfirmed(only("reports", "write"));

		expect((await move(hub, member, inA, null, "confirmed")).status).toBe(204);
		expect(await column(hub, member, a.id, "confirmed")).toEqual([inA, first, second]);
	});

	it("refuses an unknown status, a card of the old column with a new status and a status that is not a key", async () => {
		const { hub, admin, a, inA, first } = await withConfirmed(only("reports", "write"));
		const stillNew = await addReport(hub, a.id);

		for (const [after, status, message] of [
			[null, "closed", "status: no such status in the report's project."],
			[first, "closed", "status: no such status in the report's project."],
			[stillNew, "confirmed", "after: not another report of the target board column."],
			[null, 7, expect.any(String)],
		] as const) {
			const { status: code, body } = await json(await move(hub, admin, inA, after, status));
			expect([status, code, body]).toEqual([status, 400, { code: "hub_invalid_request", message }]);
		}
		expect(statusOf(hub, inA)).toBe("new");
	});

	it("answers 403 to a reader and 404 to someone who cannot read the report, even with a bad status", async () => {
		const { hub, member, inA, inB } = await hubWith(only("reports", "read"));

		expect((await move(hub, member, inA, null, "closed")).status).toBe(403);
		expect((await move(hub, member, inB, null, "closed")).status).toBe(404);
	});
});

describe("the OpenAPI document of the list", () => {
	it("gives an example page whose summaries name their assignee", async () => {
		const hub = testApp();
		const document = await (await hub.app.request("/api/v1/openapi.json")).json();
		const schema = document.paths["/api/v1/reports"].get.responses["200"].content["application/json"].schema;

		const page = z.object({ reports: z.array(reportSummarySchema), nextCursor: z.string().nullable() });
		expect(page.parse(schema.example).reports[0]?.assignee).toEqual(expect.objectContaining({ name: "Ada Admin" }));
	});
});
