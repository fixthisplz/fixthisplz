import { existsSync, writeFileSync } from "node:fs";
import { and, asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { type Actor, replaceMemberAccess } from "../src/server/access.js";
import { insertAccount } from "../src/server/auth/accounts.js";
import { priorities, reportActivity, reports } from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import {
	changeReport,
	changeReports,
	countUnread,
	decodeReportCursor,
	deleteReports,
	findReport,
	findReports,
	listPriorities,
	listReports,
	listStatuses,
	markReportSeen,
	moveReportAfter,
	placeReport,
	projectStatuses,
	REPORTS_PAGE_SIZE,
	type ReportFilters,
} from "../src/server/reports.js";
import { legacyScreenshotPath, sealedScreenshotPath } from "../src/server/screenshots.js";
import { createPriority, createStatus } from "../src/server/tracker.js";
import type { Rights } from "../src/shared/access.js";
import { testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

type Hub = ReturnType<typeof testApp>;

const READ: Rights = { reports: "read", settings: "none", notifications: "none" };
const ADMIN: Actor = { id: "admin", role: "admin", access: [] };
const member = (grants: Actor["access"]): Actor => ({ id: "member", role: "member", access: grants });

/** A hub with projects A and B, no user. */
function hubWithProjects() {
	const hub = testApp();
	const a = createProject(hub.db, { name: "A", color: "purple" });
	const b = createProject(hub.db, { name: "B", color: "green" });
	return { hub, a, b };
}

const report = (hub: Hub, id: number) => {
	const row = findReport(hub.db, id);
	if (!row) throw new Error("No such report");
	return row;
};
const activity = (hub: Hub, id: number) =>
	hub.db
		.select({ kind: reportActivity.kind, from: reportActivity.fromValue, to: reportActivity.toValue })
		.from(reportActivity)
		.where(eq(reportActivity.reportId, id))
		.orderBy(asc(reportActivity.id))
		.all();
/** A member with these rights on one project, or none; answers their id. */
const person = (hub: Hub, email: string, projectId?: number, rights: Rights = READ) => {
	const id = insertAccount(hub.db, { name: email, email, role: "member", passwordHash: "unused" });
	if (projectId !== undefined)
		replaceMemberAccess(hub.db, id, { scope: "projects", projects: [{ projectId, rights }] });
	return id;
};
const setCreatedAt = (hub: Hub, id: number, createdAt: Date) =>
	hub.db.update(reports).set({ createdAt }).where(eq(reports.id, id)).run();
const list = (hub: Hub, actor: Actor, filters: Partial<ReportFilters> = {}) =>
	listReports(hub.db, actor, { sort: "newest", limit: REPORTS_PAGE_SIZE, ...filters });
const ids = (page: { reports: { id: number }[] }) => page.reports.map((row) => row.id);

describe("listStatuses() and listPriorities()", () => {
	it("answer the lists of the projects where the actor reads reports, by project, each in its order", () => {
		const { hub, a, b } = hubWithProjects();
		createStatus(hub.db, b.id, { label: "Blocked", color: "red", isDone: false, isResolved: false });
		const keysByProject = (entries: { projectId: number; key: string }[]) =>
			entries.map((entry) => `${entry.projectId}:${entry.key}`);
		const DEFAULT = ["new", "seen", "confirmed", "in_progress", "fixed", "wont_fix", "duplicate"];

		expect(keysByProject(listStatuses(hub.db, ADMIN))).toEqual([
			...DEFAULT.map((key) => `${a.id}:${key}`),
			...[...DEFAULT, "blocked"].map((key) => `${b.id}:${key}`),
		]);
		expect(keysByProject(listPriorities(hub.db, member([{ projectId: b.id, rights: READ }])))).toEqual(
			["low", "normal", "high", "critical"].map((key) => `${b.id}:${key}`),
		);
		const settingsOnly = member([{ projectId: a.id, rights: { ...READ, reports: "none", settings: "write" } }]);
		expect(listStatuses(hub.db, settingsOnly)).toEqual([]);
		expect(listPriorities(hub.db, member([]))).toEqual([]);
	});
});

describe("projectStatuses()", () => {
	it("answers one project's statuses in board order, the resolved one flagged", () => {
		const { hub, a } = hubWithProjects();

		expect(projectStatuses(hub.db, a.id).filter((entry) => entry.isResolved)).toEqual([
			{
				projectId: a.id,
				key: "fixed",
				label: null,
				color: "green",
				position: 4,
				isDone: true,
				isLocked: false,
				isResolved: true,
			},
		]);
	});
});

describe("markReportSeen()", () => {
	it("makes a new report seen once, with its date and one status entry", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);

		const seen = markReportSeen(hub.db, report(hub, id), null);
		const again = markReportSeen(hub.db, seen, null);

		expect(seen).toMatchObject({ status: "seen", seenAt: expect.any(Date), statusChangedAt: expect.any(Date) });
		expect(again).toEqual(seen);
		expect(activity(hub, id)).toEqual([
			{ kind: "created", from: null, to: null },
			{ kind: "status", from: "new", to: "seen" },
		]);
	});

	it("leaves a report that already left new as it is", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);
		const confirmed = changeReport(hub.db, report(hub, id), null, { status: "confirmed" }, { notify: false });
		if (!("row" in confirmed)) throw new Error("Not changed");

		expect(markReportSeen(hub.db, confirmed.row, null)).toEqual(confirmed.row);
		expect(activity(hub, id)).toHaveLength(2);
	});
});

describe("changeReport()", () => {
	it("records each changed field with its old and new value", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);

		const result = changeReport(
			hub.db,
			report(hub, id),
			null,
			{ status: "in_progress", priority: "high" },
			{ notify: false },
		);

		expect(result).toEqual({ row: expect.objectContaining({ status: "in_progress", priority: "high" }) });
		expect(activity(hub, id)).toEqual([
			{ kind: "created", from: null, to: null },
			{ kind: "status", from: "new", to: "in_progress" },
			{ kind: "priority", from: "normal", to: "high" },
		]);
	});

	it("sets the seen date when a report leaves new, and keeps it afterwards", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);

		const confirmed = changeReport(hub.db, report(hub, id), null, { status: "confirmed" }, { notify: false });
		if (!("row" in confirmed)) throw new Error("Not changed");
		const back = changeReport(hub.db, confirmed.row, null, { status: "new" }, { notify: false });

		expect(confirmed.row.seenAt).toBeInstanceOf(Date);
		expect(back).toEqual({ row: expect.objectContaining({ status: "new", seenAt: confirmed.row.seenAt }) });
	});

	it("sets the done date on reaching a done status and clears it on leaving the done ones", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);

		const fixed = changeReport(hub.db, report(hub, id), null, { status: "fixed" }, { notify: false });
		if (!("row" in fixed)) throw new Error("Not changed");
		const duplicate = changeReport(hub.db, fixed.row, null, { status: "duplicate" }, { notify: false });
		if (!("row" in duplicate)) throw new Error("Not changed");
		const reopened = changeReport(hub.db, duplicate.row, null, { status: "confirmed" }, { notify: false });

		expect(fixed.row).toMatchObject({ doneAt: expect.any(Date), statusChangedAt: expect.any(Date) });
		expect(duplicate.row.doneAt).toEqual(fixed.row.doneAt);
		expect(reopened).toEqual({ row: expect.objectContaining({ doneAt: null }) });
	});

	it("writes nothing for a field given its current value", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);
		const before = report(hub, id);

		expect(changeReport(hub.db, before, null, { status: "new", priority: "normal" }, { notify: false })).toEqual({
			row: before,
		});
		expect(activity(hub, id)).toHaveLength(1);
	});

	it("refuses a status or a priority that is not one of its project's, changing nothing", async () => {
		const { hub, a, b } = hubWithProjects();
		const id = await addReport(hub, a.id);
		const before = report(hub, id);
		createStatus(hub.db, b.id, { label: "Blocked", color: "red", isDone: false, isResolved: false });
		createPriority(hub.db, b.id, { label: "Urgent", color: "red", isDefault: false });

		expect(changeReport(hub.db, before, null, { status: "closed", priority: "high" }, { notify: false })).toEqual({
			unknown: "status",
		});
		expect(changeReport(hub.db, before, null, { status: "blocked" }, { notify: false })).toEqual({ unknown: "status" });
		expect(changeReport(hub.db, before, null, { priority: "urgent" }, { notify: false })).toEqual({
			unknown: "priority",
		});
		expect(report(hub, id)).toEqual(before);
		expect(activity(hub, id)).toHaveLength(1);
	});
});

describe("changeReport() and assignees", () => {
	it("assigns someone who writes the project's reports, and unassigns, recording both", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);
		const reader = person(hub, "rita@example.com", a.id, { ...READ, reports: "write" });

		const assigned = changeReport(hub.db, report(hub, id), null, { assigneeId: reader }, { notify: false });
		if (!("row" in assigned)) throw new Error("Not changed");
		const again = changeReport(hub.db, assigned.row, null, { assigneeId: reader }, { notify: false });
		const unassigned = changeReport(hub.db, assigned.row, null, { assigneeId: null }, { notify: false });

		expect(assigned.row.assigneeId).toBe(reader);
		expect(again).toEqual({ row: assigned.row });
		expect(unassigned).toEqual({ row: expect.objectContaining({ assigneeId: null }) });
		expect(activity(hub, id)).toEqual([
			{ kind: "created", from: null, to: null },
			{ kind: "assignee", from: null, to: reader },
			{ kind: "assignee", from: reader, to: null },
		]);
	});

	it("refuses an assignee who does not write the project's reports, or does not exist, changing nothing", async () => {
		const { hub, a, b } = hubWithProjects();
		const id = await addReport(hub, a.id);
		const before = report(hub, id);
		const readerOnly = person(hub, "ray@example.com", a.id);
		const settingsOnly = person(hub, "sam@example.com", a.id, { ...READ, reports: "none", settings: "write" });
		const elsewhere = person(hub, "bob@example.com", b.id, { ...READ, reports: "write" });
		const nowhere = person(hub, "nil@example.com");

		for (const assigneeId of [readerOnly, settingsOnly, elsewhere, nowhere, "unknown-user"]) {
			expect(changeReport(hub.db, before, null, { status: "fixed", assigneeId }, { notify: false })).toEqual({
				unknown: "assignee",
			});
		}
		expect(report(hub, id)).toEqual(before);
		expect(activity(hub, id)).toHaveLength(1);
	});
});

describe("changeReports()", () => {
	it("changes every report in one go, with one entry per report that changes", async () => {
		const { hub, a, b } = hubWithProjects();
		const first = await addReport(hub, a.id);
		const second = await addReport(hub, b.id);
		changeReport(hub.db, report(hub, second), null, { status: "fixed" }, { notify: false });

		const result = changeReports(
			hub.db,
			findReports(hub.db, [first, second]),
			null,
			{ status: "fixed" },
			{ notify: false },
		);

		expect(result).toEqual({
			rows: [expect.objectContaining({ id: first, status: "fixed" }), expect.objectContaining({ id: second })],
		});
		expect(activity(hub, first).map((entry) => entry.kind)).toEqual(["created", "status"]);
		expect(activity(hub, second).map((entry) => entry.kind)).toEqual(["created", "status"]);
	});

	it("changes none of them when one refuses the change", async () => {
		const { hub, a, b } = hubWithProjects();
		const first = await addReport(hub, a.id);
		const second = await addReport(hub, b.id);
		const readerOfA = person(hub, "rita@example.com", a.id, { ...READ, reports: "write" });
		const rows = findReports(hub.db, [first, second]);

		expect(changeReports(hub.db, rows, null, { assigneeId: readerOfA }, { notify: false })).toEqual({
			unknown: "assignee",
		});
		expect(changeReports(hub.db, rows, null, { priority: "urgent" }, { notify: false })).toEqual({
			unknown: "priority",
		});
		createPriority(hub.db, a.id, { label: "Urgent", color: "red", isDefault: false });
		expect(changeReports(hub.db, rows, null, { priority: "urgent" }, { notify: false })).toEqual({
			unknown: "priority",
		});
		expect(findReports(hub.db, [first, second])).toEqual(rows);
		expect([activity(hub, first), activity(hub, second)].map((entries) => entries.length)).toEqual([1, 1]);
	});
});

describe("findReports()", () => {
	it("answers the reports among these ids that exist", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);

		expect(findReports(hub.db, [id, 999]).map((row) => row.id)).toEqual([id]);
	});
});

describe("deleteReports()", () => {
	it("deletes the reports, their history and their screenshot files, sealed or from before step 6", async () => {
		const { hub, a } = hubWithProjects();
		const withScreenshot = await addReport(hub, a.id, { screenshot: true });
		const without = await addReport(hub, a.id);
		const kept = await addReport(hub, a.id, { screenshot: true });
		const file = sealedScreenshotPath(hub.config.dataDir, withScreenshot);
		const legacy = legacyScreenshotPath(hub.config.dataDir, withScreenshot);
		writeFileSync(legacy, "jpeg");
		expect(existsSync(file)).toBe(true);

		const adminId = insertAccount(hub.db, { name: "Ada", email: "ada@example.com", role: "admin", passwordHash: "x" });
		deleteReports(hub.db, hub.config.dataDir, findReports(hub.db, [withScreenshot, without]), adminId);

		expect(findReports(hub.db, [withScreenshot, without, kept]).map((row) => row.id)).toEqual([kept]);
		expect([activity(hub, withScreenshot), activity(hub, without)]).toEqual([[], []]);
		expect(existsSync(file)).toBe(false);
		expect(existsSync(legacy)).toBe(false);
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, kept))).toBe(true);
	});
});

describe("listReports()", () => {
	it("keeps the projects where the actor reads reports", async () => {
		const { hub, a, b } = hubWithProjects();
		const inA = await addReport(hub, a.id);
		const inB = await addReport(hub, b.id);

		expect(ids(list(hub, ADMIN))).toEqual([inB, inA]);
		expect(ids(list(hub, member([{ projectId: a.id, rights: READ }])))).toEqual([inA]);
		expect(ids(list(hub, member([{ projectId: null, rights: READ }])))).toEqual([inB, inA]);
		expect(
			ids(list(hub, member([{ projectId: a.id, rights: { ...READ, reports: "none", settings: "write" } }]))),
		).toEqual([]);
	});

	it("answers a summary with an excerpt of the description", async () => {
		const { hub, a } = hubWithProjects();
		const long = `${"é".repeat(150)} and then some more words`;
		const id = await addReport(hub, a.id, { description: long, screenshot: true });

		expect(list(hub, ADMIN).reports).toEqual([
			{
				id,
				projectId: a.id,
				number: 1,
				excerpt: `${long.slice(0, 159)}…`,
				pageUrl: "https://shop.example.com/cart?coupon=…",
				status: "new",
				priority: "normal",
				createdAt: expect.any(String),
				hasScreenshot: true,
				assignee: null,
			},
		]);
	});

	it("names the assignee in the summary, for the board's cards", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);
		const reader = person(hub, "rita@example.com", a.id, { ...READ, reports: "write" });
		changeReport(hub.db, report(hub, id), null, { assigneeId: reader }, { notify: false });

		expect(list(hub, ADMIN).reports).toEqual([
			expect.objectContaining({ id, assignee: { id: reader, name: "rita@example.com" } }),
		]);
	});

	it("filters by project, statuses, priorities, the inbox and a creation date range", async () => {
		const { hub, a, b } = hubWithProjects();
		const fresh = await addReport(hub, a.id);
		const seen = await addReport(hub, a.id);
		const fixed = await addReport(hub, b.id);
		markReportSeen(hub.db, report(hub, seen), null);
		changeReport(hub.db, report(hub, fixed), null, { status: "fixed", priority: "critical" }, { notify: false });
		setCreatedAt(hub, fresh, new Date("2026-11-01T10:00:00Z"));
		setCreatedAt(hub, seen, new Date("2026-11-10T10:00:00Z"));
		setCreatedAt(hub, fixed, new Date("2026-11-20T10:00:00Z"));

		expect(ids(list(hub, ADMIN, { projectId: a.id }))).toEqual([seen, fresh]);
		expect(ids(list(hub, ADMIN, { statuses: ["new", "fixed"] }))).toEqual([fixed, fresh]);
		expect(ids(list(hub, ADMIN, { priorities: ["critical"] }))).toEqual([fixed]);
		expect(ids(list(hub, ADMIN, { inbox: true }))).toEqual([seen, fresh]);
		expect(ids(list(hub, ADMIN, { inbox: true, statuses: ["seen", "fixed"] }))).toEqual([seen]);
		expect(
			ids(
				list(hub, ADMIN, {
					createdFrom: new Date("2026-11-10T10:00:00Z"),
					createdBefore: new Date("2026-11-20T10:00:00Z"),
				}),
			),
		).toEqual([seen]);
	});

	it("sorts by creation either way, or by priority then newest, and pages with a cursor", async () => {
		const { hub, a } = hubWithProjects();
		const ids5: number[] = [];
		for (let index = 0; index < 5; index++) ids5.push(await addReport(hub, a.id));
		const [first, second, third, fourth, fifth] = ids5 as [number, number, number, number, number];
		// Two reports created in the same millisecond still page apart, by id.
		for (const [id, day] of [
			[first, 1],
			[second, 2],
			[third, 2],
			[fourth, 3],
			[fifth, 4],
		] as const) {
			setCreatedAt(hub, id, new Date(`2026-11-0${day}T10:00:00Z`));
		}
		changeReport(hub.db, report(hub, second), null, { priority: "critical" }, { notify: false });
		changeReport(hub.db, report(hub, fourth), null, { priority: "low" }, { notify: false });

		const pages = (sort: ReportFilters["sort"]) => {
			const seen: number[][] = [];
			let after: ReportFilters["after"];
			do {
				const page = list(hub, ADMIN, { sort, limit: 2, after });
				seen.push(ids(page));
				after = page.nextCursor === null ? undefined : decodeReportCursor(sort, page.nextCursor);
			} while (after);
			return seen;
		};

		expect(pages("newest")).toEqual([[fifth, fourth], [third, second], [first]]);
		expect(pages("oldest")).toEqual([[first, second], [third, fourth], [fifth]]);
		expect(pages("priority")).toEqual([[second, fifth], [third, first], [fourth]]);
	});

	it("filters by a key in any project, or by one project's key", async () => {
		const { hub, a, b } = hubWithProjects();
		const fixedInA = await addReport(hub, a.id);
		const fixedInB = await addReport(hub, b.id);
		const highInB = await addReport(hub, b.id);
		changeReport(hub.db, report(hub, fixedInA), null, { status: "fixed" }, { notify: false });
		changeReport(hub.db, report(hub, fixedInB), null, { status: "fixed" }, { notify: false });
		changeReport(hub.db, report(hub, highInB), null, { priority: "high" }, { notify: false });

		expect(ids(list(hub, ADMIN, { statuses: ["fixed"] }))).toEqual([fixedInB, fixedInA]);
		expect(ids(list(hub, ADMIN, { statuses: [`${a.id}:fixed`] }))).toEqual([fixedInA]);
		expect(ids(list(hub, ADMIN, { statuses: [`${b.id}:fixed`, `${a.id}:new`] }))).toEqual([fixedInB]);
		expect(ids(list(hub, ADMIN, { statuses: [`${a.id}:fixed`, "new"] }))).toEqual([highInB, fixedInA]);
		expect(ids(list(hub, ADMIN, { priorities: [`${b.id}:high`] }))).toEqual([highInB]);
		expect(ids(list(hub, ADMIN, { priorities: [`${a.id}:high`] }))).toEqual([]);
	});

	it("sorts by priority with each priority's position in its own project", async () => {
		const { hub, a, b } = hubWithProjects();
		const highInA = await addReport(hub, a.id);
		const lowInB = await addReport(hub, b.id);
		changeReport(hub.db, report(hub, highInA), null, { priority: "high" }, { notify: false });
		changeReport(hub.db, report(hub, lowInB), null, { priority: "low" }, { notify: false });
		// In B, low is moved to the top: its position (3) is then above A's high (2).
		hub.db.update(priorities).set({ position: 9 }).where(eq(priorities.key, "low")).run();
		hub.db
			.update(priorities)
			.set({ position: 0 })
			.where(and(eq(priorities.projectId, a.id), eq(priorities.key, "low")))
			.run();

		expect(ids(list(hub, ADMIN, { sort: "priority" }))).toEqual([lowInB, highInA]);
	});

	it("sorts a board column by position then id, and pages it with a cursor", async () => {
		const { hub, a } = hubWithProjects();
		const ids4: number[] = [];
		for (let index = 0; index < 4; index++) ids4.push(await addReport(hub, a.id));
		const [first, second, third, fourth] = ids4 as [number, number, number, number];
		hub.db.update(reports).set({ boardPosition: 5 }).where(eq(reports.id, second)).run();

		const column = { projectId: a.id, statuses: ["new"], sort: "board" as const };
		const page = list(hub, ADMIN, { ...column, limit: 2 });
		const after = decodeReportCursor("board", page.nextCursor ?? "");

		expect(ids(page)).toEqual([fourth, third]);
		expect(ids(list(hub, ADMIN, { ...column, limit: 2, after }))).toEqual([first, second]);
	});

	it("answers no cursor on the last page, even when it is full", async () => {
		const { hub, a } = hubWithProjects();
		await addReport(hub, a.id);
		await addReport(hub, a.id);

		expect(list(hub, ADMIN, { limit: 2 }).nextCursor).toBeNull();
		expect(list(hub, ADMIN, { limit: 1 }).nextCursor).toEqual(expect.any(String));
	});
});

describe("decodeReportCursor()", () => {
	it("refuses a cursor that is not one of this sort's", async () => {
		const { hub, a } = hubWithProjects();
		await addReport(hub, a.id);
		await addReport(hub, a.id);
		const cursor = list(hub, ADMIN, { sort: "newest", limit: 1 }).nextCursor ?? "";

		expect(decodeReportCursor("newest", cursor)).toEqual(expect.any(Array));
		expect(decodeReportCursor("priority", cursor)).toBeUndefined();
		expect(decodeReportCursor("newest", "not a cursor")).toBeUndefined();
		expect(decodeReportCursor("newest", Buffer.from('["x",1]').toString("base64url"))).toBeUndefined();
	});
});

describe("board positions", () => {
	const column = (hub: Hub, projectId: number, status = "new") =>
		ids(list(hub, ADMIN, { projectId, statuses: [status], sort: "board" }));

	it("put a new report at the top of its project's new column", async () => {
		const { hub, a, b } = hubWithProjects();
		const first = await addReport(hub, a.id);
		const second = await addReport(hub, a.id);
		const elsewhere = await addReport(hub, b.id);

		expect(column(hub, a.id)).toEqual([second, first]);
		expect(report(hub, elsewhere).boardPosition).toBe(0);
	});

	it("put a report whose status changes at the top of its new column", async () => {
		const { hub, a } = hubWithProjects();
		const ids3 = [await addReport(hub, a.id), await addReport(hub, a.id), await addReport(hub, a.id)];
		const [first, second, third] = ids3 as [number, number, number];
		changeReport(hub.db, report(hub, first), null, { status: "confirmed" }, { notify: false });
		changeReport(hub.db, report(hub, third), null, { status: "confirmed" }, { notify: false });
		changeReports(hub.db, findReports(hub.db, [second]), null, { status: "confirmed" }, { notify: false });

		expect(column(hub, a.id, "confirmed")).toEqual([second, third, first]);
	});

	it("move a card to the top, or right after another card, the others keeping their order", async () => {
		const { hub, a } = hubWithProjects();
		const added: number[] = [];
		for (let index = 0; index < 4; index++) added.push(await addReport(hub, a.id));
		const [first, second, third, fourth] = added as [number, number, number, number];
		expect(column(hub, a.id)).toEqual([fourth, third, second, first]);

		expect(moveReportAfter(hub.db, report(hub, first), null)).toBeUndefined();
		expect(column(hub, a.id)).toEqual([first, fourth, third, second]);
		expect(moveReportAfter(hub.db, report(hub, first), third)).toBeUndefined();
		expect(column(hub, a.id)).toEqual([fourth, third, first, second]);
		expect(moveReportAfter(hub.db, report(hub, fourth), second)).toBeUndefined();
		expect(column(hub, a.id)).toEqual([third, first, second, fourth]);
	});

	it("move a card right after one sharing its position", async () => {
		const { hub, a } = hubWithProjects();
		const added: number[] = [];
		for (let index = 0; index < 3; index++) added.push(await addReport(hub, a.id));
		const [first, second, third] = added as [number, number, number];
		hub.db.update(reports).set({ boardPosition: 0 }).run();

		moveReportAfter(hub.db, report(hub, third), first);

		expect(column(hub, a.id)).toEqual([first, third, second]);
	});

	it("refuse to move a card after itself, a missing one, or one of another column or project", async () => {
		const { hub, a, b } = hubWithProjects();
		const moved = await addReport(hub, a.id);
		const confirmed = await addReport(hub, a.id);
		const elsewhere = await addReport(hub, b.id);
		changeReport(hub.db, report(hub, confirmed), null, { status: "confirmed" }, { notify: false });
		const before = report(hub, moved);

		for (const after of [moved, 999, confirmed, elsewhere]) {
			expect(moveReportAfter(hub.db, before, after)).toBe("after");
		}
		expect(report(hub, moved)).toEqual(before);
	});

	/** Four reports of A: `moved` in new, and `top`, `middle`, `bottom` in that order in confirmed. */
	async function confirmedColumn() {
		const { hub, a, b } = hubWithProjects();
		const moved = await addReport(hub, a.id);
		const added: number[] = [];
		for (let index = 0; index < 3; index++) added.push(await addReport(hub, a.id));
		for (const id of [...added].reverse())
			changeReport(hub.db, report(hub, id), null, { status: "confirmed" }, { notify: false });
		const [top, middle, bottom] = added as [number, number, number];
		expect(column(hub, a.id, "confirmed")).toEqual([top, middle, bottom]);
		const user = person(hub, "mia@example.com", a.id);
		return { hub, a, b, moved, top, middle, bottom, user };
	}

	it("place a card in another column right after a card there, changing its status as PATCH does", async () => {
		const { hub, a, moved, top, middle, bottom, user } = await confirmedColumn();

		expect(
			placeReport(hub.db, report(hub, moved), user, { status: "confirmed", after: middle }, { notify: false }),
		).toBeUndefined();

		expect(column(hub, a.id, "confirmed")).toEqual([top, middle, moved, bottom]);
		expect(column(hub, a.id, "new")).toEqual([]);
		expect(report(hub, moved)).toMatchObject({
			status: "confirmed",
			statusChangedAt: expect.any(Date),
			seenAt: expect.any(Date),
			doneAt: null,
		});
		const entries = hub.db
			.select({ kind: reportActivity.kind, userId: reportActivity.userId })
			.from(reportActivity)
			.where(eq(reportActivity.reportId, moved))
			.all();
		expect(entries).toEqual([
			{ kind: "created", userId: null },
			{ kind: "status", userId: user },
		]);
		expect(activity(hub, moved).at(-1)).toEqual({ kind: "status", from: "new", to: "confirmed" });
	});

	it("place a card at the top of another column with no card before it", async () => {
		const { hub, a, moved, top, middle, bottom } = await confirmedColumn();

		expect(
			placeReport(hub.db, report(hub, moved), null, { status: "confirmed", after: null }, { notify: false }),
		).toBeUndefined();

		expect(column(hub, a.id, "confirmed")).toEqual([moved, top, middle, bottom]);
	});

	it("set the done date on a done column and clear it on leaving the done ones", async () => {
		const { hub, a, moved, top } = await confirmedColumn();
		const fixed = await addReport(hub, a.id);
		changeReport(hub.db, report(hub, fixed), null, { status: "fixed" }, { notify: false });

		placeReport(hub.db, report(hub, moved), null, { status: "fixed", after: fixed }, { notify: false });
		expect(report(hub, moved).doneAt).toBeInstanceOf(Date);
		expect(column(hub, a.id, "fixed")).toEqual([fixed, moved]);
		placeReport(hub.db, report(hub, moved), null, { status: "confirmed", after: top }, { notify: false });
		expect(report(hub, moved).doneAt).toBeNull();
	});

	it("only reorder a card given its own status, with no history entry", async () => {
		const { hub, a, top, middle, bottom } = await confirmedColumn();

		expect(
			placeReport(hub.db, report(hub, top), null, { status: "confirmed", after: bottom }, { notify: false }),
		).toBeUndefined();
		expect(placeReport(hub.db, report(hub, middle), null, { after: null }, { notify: false })).toBeUndefined();

		expect(column(hub, a.id, "confirmed")).toEqual([middle, bottom, top]);
		expect(activity(hub, top).map((entry) => entry.kind)).toEqual(["created", "status"]);
	});

	it("refuse a status of no column of the project, or a card not of the target column, writing nothing", async () => {
		const { hub, a, b, moved, middle } = await confirmedColumn();
		const stillNew = await addReport(hub, a.id);
		const elsewhere = await addReport(hub, b.id);
		createStatus(hub.db, b.id, { label: "Blocked", color: "red", isDone: false, isResolved: false });
		const before = report(hub, moved);

		expect(placeReport(hub.db, before, null, { status: "blocked", after: null }, { notify: false })).toEqual({
			unknown: "status",
		});
		expect(placeReport(hub.db, before, null, { status: "blocked", after: 999 }, { notify: false })).toEqual({
			unknown: "status",
		});
		for (const after of [stillNew, elsewhere, moved, 999]) {
			expect(placeReport(hub.db, before, null, { status: "confirmed", after }, { notify: false })).toBe("after");
		}
		expect(placeReport(hub.db, before, null, { after: middle }, { notify: false })).toBe("after");
		expect(report(hub, moved)).toEqual(before);
		expect(activity(hub, moved)).toHaveLength(1);
	});
});

describe("countUnread()", () => {
	it("counts the new reports of the projects where the actor reads reports", async () => {
		const { hub, a, b } = hubWithProjects();
		await addReport(hub, a.id);
		const seen = await addReport(hub, a.id);
		await addReport(hub, b.id);
		markReportSeen(hub.db, report(hub, seen), null);

		expect(countUnread(hub.db, ADMIN)).toBe(2);
		expect(countUnread(hub.db, member([{ projectId: a.id, rights: READ }]))).toBe(1);
		expect(countUnread(hub.db, member([]))).toBe(0);
	});
});
