import { existsSync } from "node:fs";
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { type Actor, replaceMemberAccess } from "../src/server/access.js";
import { insertAccount } from "../src/server/auth/accounts.js";
import { reportActivity, reports } from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import {
	addReportNote,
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
	REPORTS_PAGE_SIZE,
	type ReportFilters,
} from "../src/server/reports.js";
import { screenshotPath } from "../src/server/screenshots.js";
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
	it("answer the plugin's statuses and priorities seeded by the migration, in board order", () => {
		const { hub } = hubWithProjects();

		expect(listStatuses(hub.db)).toEqual([
			{ key: "new", label: null, color: "purple", position: 0, isDone: false, isLocked: true },
			{ key: "seen", label: null, color: "grey", position: 1, isDone: false, isLocked: true },
			{ key: "confirmed", label: null, color: "orange", position: 2, isDone: false, isLocked: false },
			{ key: "in_progress", label: null, color: "purple", position: 3, isDone: false, isLocked: false },
			{ key: "fixed", label: null, color: "green", position: 4, isDone: true, isLocked: false },
			{ key: "wont_fix", label: null, color: "grey", position: 5, isDone: true, isLocked: false },
			{ key: "duplicate", label: null, color: "grey", position: 6, isDone: true, isLocked: false },
		]);
		expect(listPriorities(hub.db)).toEqual([
			{ key: "low", label: null, color: "grey", position: 0, isDefault: false },
			{ key: "normal", label: null, color: "grey", position: 1, isDefault: true },
			{ key: "high", label: null, color: "orange", position: 2, isDefault: false },
			{ key: "critical", label: null, color: "red", position: 3, isDefault: false },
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
		const confirmed = changeReport(hub.db, report(hub, id), null, { status: "confirmed" });
		if (!("row" in confirmed)) throw new Error("Not changed");

		expect(markReportSeen(hub.db, confirmed.row, null)).toEqual(confirmed.row);
		expect(activity(hub, id)).toHaveLength(2);
	});
});

describe("changeReport()", () => {
	it("records each changed field with its old and new value", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);

		const result = changeReport(hub.db, report(hub, id), null, { status: "in_progress", priority: "high" });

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

		const confirmed = changeReport(hub.db, report(hub, id), null, { status: "confirmed" });
		if (!("row" in confirmed)) throw new Error("Not changed");
		const back = changeReport(hub.db, confirmed.row, null, { status: "new" });

		expect(confirmed.row.seenAt).toBeInstanceOf(Date);
		expect(back).toEqual({ row: expect.objectContaining({ status: "new", seenAt: confirmed.row.seenAt }) });
	});

	it("sets the done date on reaching a done status and clears it on leaving the done ones", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);

		const fixed = changeReport(hub.db, report(hub, id), null, { status: "fixed" });
		if (!("row" in fixed)) throw new Error("Not changed");
		const duplicate = changeReport(hub.db, fixed.row, null, { status: "duplicate" });
		if (!("row" in duplicate)) throw new Error("Not changed");
		const reopened = changeReport(hub.db, duplicate.row, null, { status: "confirmed" });

		expect(fixed.row).toMatchObject({ doneAt: expect.any(Date), statusChangedAt: expect.any(Date) });
		expect(duplicate.row.doneAt).toEqual(fixed.row.doneAt);
		expect(reopened).toEqual({ row: expect.objectContaining({ doneAt: null }) });
	});

	it("writes nothing for a field given its current value", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);
		const before = report(hub, id);

		expect(changeReport(hub.db, before, null, { status: "new", priority: "normal" })).toEqual({ row: before });
		expect(activity(hub, id)).toHaveLength(1);
	});

	it("refuses a status or a priority that does not exist, changing nothing", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);
		const before = report(hub, id);

		expect(changeReport(hub.db, before, null, { status: "closed", priority: "high" })).toEqual({ unknown: "status" });
		expect(changeReport(hub.db, before, null, { priority: "urgent" })).toEqual({ unknown: "priority" });
		expect(report(hub, id)).toEqual(before);
		expect(activity(hub, id)).toHaveLength(1);
	});
});

describe("changeReport() and assignees", () => {
	it("assigns someone who writes the project's reports, and unassigns, recording both", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);
		const reader = person(hub, "rita@example.com", a.id, { ...READ, reports: "write" });

		const assigned = changeReport(hub.db, report(hub, id), null, { assigneeId: reader });
		if (!("row" in assigned)) throw new Error("Not changed");
		const again = changeReport(hub.db, assigned.row, null, { assigneeId: reader });
		const unassigned = changeReport(hub.db, assigned.row, null, { assigneeId: null });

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
			expect(changeReport(hub.db, before, null, { status: "fixed", assigneeId })).toEqual({ unknown: "assignee" });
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
		changeReport(hub.db, report(hub, second), null, { status: "fixed" });

		const result = changeReports(hub.db, findReports(hub.db, [first, second]), null, { status: "fixed" });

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

		expect(changeReports(hub.db, rows, null, { assigneeId: readerOfA })).toEqual({ unknown: "assignee" });
		expect(changeReports(hub.db, rows, null, { priority: "urgent" })).toEqual({ unknown: "priority" });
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

describe("addReportNote()", () => {
	it("stores a note as a history entry with its author and answers it", async () => {
		const { hub, a } = hubWithProjects();
		const id = await addReport(hub, a.id);
		const author = person(hub, "rita@example.com", a.id);

		const entry = addReportNote(hub.db, id, author, "Reproduced on Firefox.");

		expect(entry).toEqual({
			id: expect.any(Number),
			at: expect.any(String),
			kind: "note",
			user: { id: author, name: "rita@example.com" },
			fromValue: null,
			toValue: null,
			body: "Reproduced on Firefox.",
		});
		expect(activity(hub, id).map((row) => row.kind)).toEqual(["created", "note"]);
	});
});

describe("deleteReports()", () => {
	it("deletes the reports, their history and their screenshot files", async () => {
		const { hub, a } = hubWithProjects();
		const withScreenshot = await addReport(hub, a.id, { screenshot: true });
		const without = await addReport(hub, a.id);
		const kept = await addReport(hub, a.id, { screenshot: true });
		const file = screenshotPath(hub.config.dataDir, withScreenshot);
		expect(existsSync(file)).toBe(true);

		deleteReports(hub.db, hub.config.dataDir, findReports(hub.db, [withScreenshot, without]));

		expect(findReports(hub.db, [withScreenshot, without, kept]).map((row) => row.id)).toEqual([kept]);
		expect([activity(hub, withScreenshot), activity(hub, without)]).toEqual([[], []]);
		expect(existsSync(file)).toBe(false);
		expect(existsSync(screenshotPath(hub.config.dataDir, kept))).toBe(true);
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
		changeReport(hub.db, report(hub, id), null, { assigneeId: reader });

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
		changeReport(hub.db, report(hub, fixed), null, { status: "fixed", priority: "critical" });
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
		changeReport(hub.db, report(hub, second), null, { priority: "critical" });
		changeReport(hub.db, report(hub, fourth), null, { priority: "low" });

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
