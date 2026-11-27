import { existsSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { replaceMemberAccess } from "../src/server/access.js";
import { insertAccount } from "../src/server/auth/accounts.js";
import { reportActivity, reports, user } from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import { sealedScreenshotPath } from "../src/server/screenshots.js";
import type { Rights } from "../src/shared/access.js";
import { MAX_BULK_REPORTS, MAX_NOTE_LENGTH } from "../src/shared/limits.js";
import { call, memberSignedIn, signedIn, type TestSession, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

type Hub = ReturnType<typeof testApp>;

const NONE: Rights = { reports: "none", settings: "none", notifications: "none" };
const only = (area: keyof Rights, level: Rights[keyof Rights]): Rights => ({ ...NONE, [area]: level });

/**
 * An admin, projects A and B with one report each (A's with a screenshot), the signed-in member Mia with `rights` on
 * A, and people who are never signed in: Rita writes A's reports, Ray only reads them, Sam only writes A's settings,
 * Bob writes B's reports.
 */
async function hubWith(rights: Rights) {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const a = createProject(hub.db, { name: "A", color: "purple" });
	const b = createProject(hub.db, { name: "B", color: "green" });
	const inA = await addReport(hub, a.id, { screenshot: true });
	const inB = await addReport(hub, b.id);
	const member = await memberSignedIn(hub, { scope: "projects", projects: [{ projectId: a.id, rights }] });
	const person = (name: string, projectId: number, personRights: Rights) => {
		const id = insertAccount(hub.db, { name, email: `${name}@example.com`, role: "member", passwordHash: "unused" });
		replaceMemberAccess(hub.db, id, { scope: "projects", projects: [{ projectId, rights: personRights }] });
		return id;
	};
	const rita = person("Rita", a.id, only("reports", "write"));
	const ray = person("Ray", a.id, only("reports", "read"));
	const sam = person("Sam", a.id, only("settings", "write"));
	const bob = person("Bob", b.id, only("reports", "write"));
	return { hub, admin, member, a, b, inA, inB, rita, ray, sam, bob };
}

const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const send = (hub: Hub, method: string, path: string, session: TestSession, body?: unknown) =>
	call(hub.app, method, path, { session, body });
const row = (hub: Hub, id: number) => hub.db.select().from(reports).where(eq(reports.id, id)).get();
const kinds = (hub: Hub, id: number) =>
	hub.db
		.select({ kind: reportActivity.kind })
		.from(reportActivity)
		.where(eq(reportActivity.reportId, id))
		.all()
		.map((entry) => entry.kind);
const idOf = (hub: Hub, email: string) => hub.db.select().from(user).where(eq(user.email, email)).get()?.id;

describe("signed out", () => {
	it("answers 401 on every report action and on the assignees", async () => {
		const { hub, a, inA } = await hubWith(only("reports", "write"));

		for (const [method, path, body] of [
			["PATCH", `/api/v1/reports/${inA}`, { assigneeId: null }],
			["POST", `/api/v1/reports/${inA}/notes`, { body: "Seen." }],
			["POST", "/api/v1/reports/bulk", { ids: [inA], action: "delete" }],
			["DELETE", `/api/v1/reports/${inA}`, undefined],
			["GET", `/api/v1/projects/${a.id}/assignees`, undefined],
		] as const) {
			const { status, body: answer } = await json(await call(hub.app, method, path, { body }));
			expect([method, path, status, answer.code]).toEqual([method, path, 401, "hub_unauthenticated"]);
		}
		expect(row(hub, inA)).toBeDefined();
	});
});

describe("PATCH /api/v1/reports/{id} with an assignee", () => {
	it("assigns someone who writes the project's reports and unassigns, recording both in the history", async () => {
		const { hub, member, inA, rita } = await hubWith(only("reports", "write"));

		const assigned = await json(await send(hub, "PATCH", `/api/v1/reports/${inA}`, member, { assigneeId: rita }));
		const unassigned = await json(await send(hub, "PATCH", `/api/v1/reports/${inA}`, member, { assigneeId: null }));
		const history = await json(await call(hub.app, "GET", `/api/v1/reports/${inA}/activity`, { session: member }));

		expect(assigned).toEqual({ status: 200, body: expect.objectContaining({ id: inA, assigneeId: rita }) });
		expect(unassigned.body.assigneeId).toBeNull();
		expect(history.body.activity.slice(1)).toEqual([
			expect.objectContaining({ kind: "assignee", fromValue: null, toValue: rita, user: expect.any(Object) }),
			expect.objectContaining({ kind: "assignee", fromValue: rita, toValue: null }),
		]);
	});

	it("changes status, priority and assignee together", async () => {
		const { hub, admin, inA, rita } = await hubWith(only("reports", "read"));

		const { body } = await json(
			await send(hub, "PATCH", `/api/v1/reports/${inA}`, admin, {
				status: "fixed",
				priority: "high",
				assigneeId: rita,
			}),
		);

		expect(body).toMatchObject({ status: "fixed", priority: "high", assigneeId: rita, doneAt: expect.any(String) });
		expect(kinds(hub, inA)).toEqual(["created", "status", "priority", "assignee"]);
	});

	it("refuses someone who does not write the project's reports, changing nothing", async () => {
		const { hub, admin, inA, ray, sam, bob } = await hubWith(only("reports", "read"));

		for (const assigneeId of [ray, sam, bob, "nobody", 12]) {
			const answer = await json(
				await send(hub, "PATCH", `/api/v1/reports/${inA}`, admin, { status: "fixed", assigneeId }),
			);
			expect([assigneeId, answer.status, answer.body.code]).toEqual([assigneeId, 400, "hub_invalid_request"]);
		}
		expect(row(hub, inA)).toMatchObject({ status: "new", assigneeId: null });
	});

	it("answers 403 to a reader and 404 to someone who cannot read the reports", async () => {
		for (const [rights, expected] of [
			[only("reports", "read"), 403],
			[only("settings", "write"), 404],
		] as const) {
			const { hub, member, inA, rita } = await hubWith(rights);

			const response = await send(hub, "PATCH", `/api/v1/reports/${inA}`, member, { assigneeId: rita });

			expect(response.status).toBe(expected);
			expect(row(hub, inA)?.assigneeId).toBeNull();
		}
	});
});

describe("POST /api/v1/reports/{id}/notes", () => {
	it("adds a trimmed note to the history for reports: write, answering the entry", async () => {
		const { hub, member, inA } = await hubWith(only("reports", "write"));

		const { status, body } = await json(
			await send(hub, "POST", `/api/v1/reports/${inA}/notes`, member, { body: "  Reproduced on Firefox.\n" }),
		);

		expect(status).toBe(201);
		expect(body).toEqual({
			id: expect.any(Number),
			at: expect.any(String),
			kind: "note",
			user: { id: idOf(hub, "mia@example.com"), name: "Mia Member" },
			fromValue: null,
			toValue: null,
			body: "Reproduced on Firefox.",
			editedAt: null,
			mentions: [],
		});
		expect(kinds(hub, inA)).toEqual(["created", "note"]);
	});

	it("refuses an empty, blank or too long note, or other fields", async () => {
		const { hub, admin, inA } = await hubWith(only("reports", "write"));

		for (const body of [
			{},
			{ body: "" },
			{ body: " \n\t " },
			{ body: "x".repeat(MAX_NOTE_LENGTH + 1) },
			{ note: "Hi" },
		]) {
			const answer = await json(await send(hub, "POST", `/api/v1/reports/${inA}/notes`, admin, body));
			expect(answer.status).toBe(400);
			expect(answer.body.code).toBe("hub_invalid_request");
		}
		const longest = await send(hub, "POST", `/api/v1/reports/${inA}/notes`, admin, {
			body: "x".repeat(MAX_NOTE_LENGTH),
		});
		expect(longest.status).toBe(201);
	});

	it("answers 403 to a reader and 404 to someone who cannot read the reports", async () => {
		for (const [rights, expected] of [
			[only("reports", "read"), 403],
			[only("settings", "write"), 404],
		] as const) {
			const { hub, member, inA, inB } = await hubWith(rights);

			const onA = await send(hub, "POST", `/api/v1/reports/${inA}/notes`, member, { body: "Seen." });
			const onB = await send(hub, "POST", `/api/v1/reports/${inB}/notes`, member, { body: "Seen." });

			expect([onA.status, onB.status]).toEqual([expected, 404]);
			expect([kinds(hub, inA), kinds(hub, inB)]).toEqual([["created"], ["created"]]);
		}
	});

	it("needs the session's CSRF token", async () => {
		const { hub, member, inA } = await hubWith(only("reports", "write"));

		const response = await call(hub.app, "POST", `/api/v1/reports/${inA}/notes`, {
			session: member,
			csrfToken: null,
			body: { body: "Seen." },
		});

		expect((await json(response)).body.code).toBe("hub_csrf_invalid");
		expect(kinds(hub, inA)).toEqual(["created"]);
	});
});

describe("DELETE /api/v1/reports/{id}", () => {
	it("deletes the report, its history and its screenshot for reports: write", async () => {
		const { hub, member, inA } = await hubWith(only("reports", "write"));
		const file = sealedScreenshotPath(hub.config.dataDir, inA);

		const response = await send(hub, "DELETE", `/api/v1/reports/${inA}`, member);

		expect(response.status).toBe(204);
		expect(row(hub, inA)).toBeUndefined();
		expect(kinds(hub, inA)).toEqual([]);
		expect(existsSync(file)).toBe(false);
		expect((await call(hub.app, "GET", `/api/v1/reports/${inA}`, { session: member })).status).toBe(404);
	});

	it("answers 403 to a reader and 404 to someone who cannot read the reports or for no such report", async () => {
		for (const [rights, expected] of [
			[only("reports", "read"), 403],
			[only("settings", "write"), 404],
		] as const) {
			const { hub, member, inA, inB } = await hubWith(rights);

			const onA = await send(hub, "DELETE", `/api/v1/reports/${inA}`, member);
			const onB = await send(hub, "DELETE", `/api/v1/reports/${inB}`, member);
			const missing = await send(hub, "DELETE", "/api/v1/reports/999", member);

			expect([onA.status, onB.status, missing.status]).toEqual([expected, 404, 404]);
			expect([row(hub, inA), row(hub, inB)].every(Boolean)).toBe(true);
			expect(existsSync(sealedScreenshotPath(hub.config.dataDir, inA))).toBe(true);
		}
	});

	it("needs the session's CSRF token", async () => {
		const { hub, member, inA } = await hubWith(only("reports", "write"));

		const response = await call(hub.app, "DELETE", `/api/v1/reports/${inA}`, { session: member, csrfToken: null });

		expect(response.status).toBe(403);
		expect(row(hub, inA)).toBeDefined();
	});
});

describe("POST /api/v1/reports/bulk", () => {
	/** A third report, in A, so a bulk action can span projects. */
	async function threeReports(rights: Rights) {
		const hub = await hubWith(rights);
		const alsoInA = await addReport(hub.hub, hub.a.id);
		return { ...hub, alsoInA };
	}
	const bulk = (hub: Hub, session: TestSession, body: unknown) =>
		send(hub, "POST", "/api/v1/reports/bulk", session, body);
	const statuses = (hub: Hub, ids: number[]) =>
		hub.db
			.select({ id: reports.id, status: reports.status })
			.from(reports)
			.where(inArray(reports.id, ids))
			.all()
			.map((entry) => entry.status);

	it("changes the status, priority or assignee of every report, with one history entry each", async () => {
		const { hub, admin, inA, alsoInA, inB, rita } = await threeReports(only("reports", "write"));

		const status = await bulk(hub, admin, { ids: [inA, inB], action: "status", value: "fixed" });
		const priority = await bulk(hub, admin, { ids: [inA, inB], action: "priority", value: "critical" });
		const assignee = await bulk(hub, admin, { ids: [inA, alsoInA], action: "assignee", value: rita });
		const unassign = await bulk(hub, admin, { ids: [inA], action: "assignee", value: null });

		expect([status.status, priority.status, assignee.status, unassign.status]).toEqual([204, 204, 204, 204]);
		expect(row(hub, inA)).toMatchObject({ status: "fixed", priority: "critical", assigneeId: null });
		expect(row(hub, inB)).toMatchObject({ status: "fixed", priority: "critical", doneAt: expect.any(Date) });
		expect(row(hub, alsoInA)).toMatchObject({ status: "new", assigneeId: rita });
		expect(kinds(hub, inA)).toEqual(["created", "status", "priority", "assignee", "assignee"]);
		expect(kinds(hub, inB)).toEqual(["created", "status", "priority"]);
	});

	it("deletes every report with its history and screenshot", async () => {
		const { hub, member, inA, alsoInA } = await threeReports(only("reports", "write"));

		const response = await bulk(hub, member, { ids: [inA, alsoInA], action: "delete" });

		expect(response.status).toBe(204);
		expect([row(hub, inA), row(hub, alsoInA)]).toEqual([undefined, undefined]);
		expect(kinds(hub, inA)).toEqual([]);
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, inA))).toBe(false);
	});

	it("changes nothing and answers 404 when one report is hidden or missing, 403 when one is only readable", async () => {
		for (const [rights, expected] of [
			[only("reports", "read"), 403],
			[only("settings", "write"), 404],
			[only("reports", "write"), 404],
		] as const) {
			const { hub, member, inA, alsoInA, inB } = await threeReports(rights);
			const ids = rights.reports === "write" ? [inA, alsoInA, 999] : [inA, alsoInA];

			const changed = await bulk(hub, member, { ids, action: "status", value: "fixed" });
			const deleted = await bulk(hub, member, { ids, action: "delete" });
			const withB = await bulk(hub, member, { ids: [inA, inB], action: "delete" });

			expect([rights, changed.status, deleted.status, withB.status]).toEqual([rights, expected, expected, 404]);
			expect(statuses(hub, [inA, alsoInA, inB])).toEqual(["new", "new", "new"]);
		}
	});

	it("changes nothing when the value does not fit one of the reports", async () => {
		const { hub, admin, a, inA, inB, rita } = await threeReports(only("reports", "write"));
		// Only A has these: B's reports refuse them.
		await send(hub, "POST", `/api/v1/projects/${a.id}/statuses`, admin, { label: "Blocked", color: "red" });
		await send(hub, "POST", `/api/v1/projects/${a.id}/priorities`, admin, { label: "Urgent", color: "red" });

		for (const body of [
			{ ids: [inA, inB], action: "status", value: "blocked" },
			{ ids: [inA, inB], action: "assignee", value: rita },
			{ ids: [inA, inB], action: "status", value: "closed" },
			{ ids: [inA, inB], action: "priority", value: "urgent" },
		]) {
			const answer = await json(await bulk(hub, admin, body));
			expect([body, answer.status, answer.body.code]).toEqual([body, 400, "hub_invalid_request"]);
		}
		expect([row(hub, inA), row(hub, inB)]).toEqual([
			expect.objectContaining({ status: "new", priority: "normal", assigneeId: null }),
			expect.objectContaining({ status: "new", priority: "normal", assigneeId: null }),
		]);
		expect(kinds(hub, inA)).toEqual(["created"]);
	});

	it("refuses an invalid body", async () => {
		const { hub, admin, inA } = await threeReports(only("reports", "write"));
		const tooMany = Array.from({ length: MAX_BULK_REPORTS + 1 }, (_, index) => index + 1);

		for (const body of [
			{},
			{ ids: [], action: "delete" },
			{ ids: tooMany, action: "delete" },
			{ ids: [inA, inA], action: "delete" },
			{ ids: ["one"], action: "delete" },
			{ ids: [inA], action: "archive" },
			{ ids: [inA], action: "status" },
			{ ids: [inA], action: "priority", value: null },
			{ ids: [inA], action: "delete", value: "now" },
		]) {
			const answer = await json(await bulk(hub, admin, body));
			expect(answer.status).toBe(400);
			expect(answer.body.code).toBe("hub_invalid_request");
		}
		expect(row(hub, inA)).toBeDefined();
	});

	it("needs the session's CSRF token", async () => {
		const { hub, member, inA } = await threeReports(only("reports", "write"));

		const response = await call(hub.app, "POST", "/api/v1/reports/bulk", {
			session: member,
			csrfToken: null,
			body: { ids: [inA], action: "delete" },
		});

		expect(response.status).toBe(403);
		expect(row(hub, inA)).toBeDefined();
	});
});

describe("GET /api/v1/projects/{id}/assignees", () => {
	it("lists who writes the project's reports, admins first then by name, to anyone with a reports right", async () => {
		for (const rights of [only("reports", "read"), only("reports", "write")]) {
			const { hub, member, a, rita } = await hubWith(rights);

			const { status, body } = await json(
				await call(hub.app, "GET", `/api/v1/projects/${a.id}/assignees`, { session: member }),
			);

			const mia = { id: idOf(hub, "mia@example.com"), name: "Mia Member" };
			expect(status).toBe(200);
			expect(body).toEqual({
				assignees: [
					{ id: idOf(hub, "ada@example.com"), name: "Ada Admin" },
					...(rights.reports === "write" ? [mia] : []),
					{ id: rita, name: "Rita" },
				],
			});
		}
	});

	it("answers 403 to someone who sees the project without a reports right, 404 to someone who does not see it", async () => {
		const { hub, member, a, b } = await hubWith(only("settings", "write"));
		const get = (id: number) => call(hub.app, "GET", `/api/v1/projects/${id}/assignees`, { session: member });

		expect((await json(await get(a.id))).body.code).toBe("hub_forbidden");
		expect((await get(b.id)).status).toBe(404);
		expect((await get(999)).status).toBe(404);
		expect((await call(hub.app, "GET", "/api/v1/projects/abc/assignees", { session: member })).status).toBe(400);
	});
});

describe("the OpenAPI document", () => {
	it("describes the report actions with an example body", async () => {
		const hub = testApp();
		const document = await (await hub.app.request("/api/v1/openapi.json")).json();
		const bodyOf = (path: string, method: string) =>
			document.paths[path][method].requestBody.content["application/json"].schema;

		expect(bodyOf("/api/v1/reports/bulk", "post").example).toEqual({ ids: [12, 13], action: "status", value: "fixed" });
		expect(bodyOf("/api/v1/reports/{id}/notes", "post").example).toEqual({
			body: "Reproduced on Firefox 140.",
			mentions: [],
		});
		expect(bodyOf("/api/v1/reports/{id}", "patch").example).toEqual(expect.objectContaining({ status: "confirmed" }));
		expect(bodyOf("/api/v1/reports/{id}/position", "put").example).toEqual({ after: 12, status: "confirmed" });
		expect(bodyOf("/api/v1/me/preferences", "patch").example).toEqual({ closeReportOnClickOutside: true });
		expect(document.paths["/api/v1/me/preferences"].get.tags).toEqual(["Me"]);
		expect(document.paths["/api/v1/me/preferences"].patch.tags).toEqual(["Me"]);
		expect(document.paths["/api/v1/reports/{id}"].delete).toBeDefined();
		expect(document.paths["/api/v1/projects/{id}/assignees"].get).toBeDefined();
	});
});
