import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { reports, user } from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import { reporterEmailCrypto } from "../src/server/reporter-email.js";
import { screenshotPath } from "../src/server/screenshots.js";
import type { Rights } from "../src/shared/access.js";
import { call, memberSignedIn, signedIn, type TestSession, testApp } from "./helpers.js";
import { addReport, CONTEXT } from "./report-fixtures.js";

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
			["GET", "/api/v1/reports/unread"],
			["GET", `/api/v1/reports/${inA}`],
			["GET", `/api/v1/reports/${inA}/screenshot.jpg`],
			["GET", `/api/v1/reports/${inA}/activity`],
			["POST", `/api/v1/reports/${inA}/seen`],
			["PATCH", `/api/v1/reports/${inA}`],
			["GET", "/api/v1/statuses"],
			["GET", "/api/v1/priorities"],
		] as const) {
			const body = method === "PATCH" ? { status: "fixed" } : undefined;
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
			reporterEmailUnreadable: false,
			status: "new",
			priority: "normal",
			assigneeId: null,
			seenAt: null,
			statusChangedAt: null,
			doneAt: null,
		});
		expect(statusOf(hub, inA)).toBe("new");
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
			reporterEmailUnreadable: false,
		});
	});

	it("still opens and changes a report whose e-mail another secret encrypted, marking the e-mail unreadable", async () => {
		const { hub, admin, inA } = await hubWith(only("reports", "read"));
		const otherSecret = reporterEmailCrypto(randomBytes(32));
		hub.db
			.update(reports)
			.set({ reporterEmailEnc: otherSecret.encrypt(EMAIL) })
			.where(eq(reports.id, inA))
			.run();
		const unreadable = { reporterEmail: null, reporterEmailUnreadable: true };

		expect(await json(await get(hub, `/api/v1/reports/${inA}`, admin))).toMatchObject({
			status: 200,
			body: unreadable,
		});
		expect(await json(await call(hub.app, "POST", `/api/v1/reports/${inA}/seen`, { session: admin }))).toMatchObject({
			status: 200,
			body: unreadable,
		});
		expect(
			await json(await call(hub.app, "PATCH", `/api/v1/reports/${inA}`, { session: admin, body: { status: "fixed" } })),
		).toMatchObject({ status: 200, body: { ...unreadable, status: "fixed" } });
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
		expect(Buffer.from(await response.arrayBuffer())).toEqual(readFileSync(screenshotPath(hub.config.dataDir, inA)));
	});

	it("answers 404 without a screenshot or without the right to read the reports", async () => {
		const { hub, admin, member, inA, inB } = await hubWith(only("settings", "write"));

		expect((await get(hub, `/api/v1/reports/${inB}/screenshot.jpg`, admin)).status).toBe(404);
		expect((await get(hub, `/api/v1/reports/${inA}/screenshot.jpg`, member)).status).toBe(404);
	});
});

describe("GET /api/v1/statuses and /api/v1/priorities", () => {
	it("answer the hub's statuses and priorities to anyone signed in, even without any right", async () => {
		const hub = testApp();
		await signedIn(hub.app);
		const nobody = await memberSignedIn(hub, null);

		const statuses = await json(await get(hub, "/api/v1/statuses", nobody));
		const priorities = await json(await get(hub, "/api/v1/priorities", nobody));

		expect(statuses.status).toBe(200);
		expect(statuses.body.statuses.map((row: { key: string }) => row.key)).toEqual([
			"new",
			"seen",
			"confirmed",
			"in_progress",
			"fixed",
			"wont_fix",
			"duplicate",
		]);
		expect(priorities.body.priorities).toContainEqual({
			key: "normal",
			label: null,
			color: "grey",
			position: 1,
			isDefault: true,
		});
	});
});
