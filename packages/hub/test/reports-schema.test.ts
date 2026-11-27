import type { ReportContext } from "@fixthisplz/schema";
import { and, asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { type HubDatabase, openDatabase } from "../src/server/db/database.js";
import {
	noteMentions,
	priorities,
	projects,
	reportActivity,
	reports,
	statuses,
	user,
} from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import { migrationsFolder, migrationsUpTo, tempDataDir, testDatabase } from "./helpers.js";

const CONTEXT = { schema_version: 1, url: "https://example.com/contact" } as unknown as ReportContext;

function addProject(db: HubDatabase, name = "Site"): number {
	return createProject(db, { name, color: "purple" }).id;
}

const statusesOf = (db: HubDatabase, projectId: number) =>
	db.select().from(statuses).where(eq(statuses.projectId, projectId)).orderBy(asc(statuses.position)).all();
const prioritiesOf = (db: HubDatabase, projectId: number) =>
	db.select().from(priorities).where(eq(priorities.projectId, projectId)).orderBy(asc(priorities.position)).all();

function addUser(db: HubDatabase, id: string): string {
	db.insert(user)
		.values({ id, name: id, email: `${id}@example.com`, role: "member" })
		.run();
	return id;
}

function addReport(db: HubDatabase, values: Partial<typeof reports.$inferInsert> & { projectId: number }) {
	return db
		.insert(reports)
		.values({
			number: 1,
			description: "The button does nothing",
			pageUrl: "https://example.com/contact",
			context: CONTEXT,
			priority: "normal",
			...values,
		})
		.returning()
		.get();
}

describe("statuses", () => {
	it("start, in every new project, with the plugin's: new and seen locked, the last three done, fixed resolved", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);
		const row = (key: string, color: string, position: number, flags: Partial<typeof statuses.$inferSelect> = {}) => ({
			projectId,
			key,
			label: null,
			color,
			position,
			isDone: false,
			isLocked: false,
			isResolved: false,
			...flags,
		});

		expect(statusesOf(db, projectId)).toEqual([
			row("new", "purple", 0, { isLocked: true }),
			row("seen", "grey", 1, { isLocked: true }),
			row("confirmed", "orange", 2),
			row("in_progress", "purple", 3),
			row("fixed", "green", 4, { isDone: true, isResolved: true }),
			row("wont_fix", "grey", 5, { isDone: true }),
			row("duplicate", "grey", 6, { isDone: true }),
		]);
	});

	it("keep keys unique in a project only", () => {
		const { db } = testDatabase();
		const a = addProject(db, "A");
		addProject(db, "B");
		const status = { projectId: a, key: "fixed", color: "green", position: 9, isDone: false, isLocked: false } as const;

		expect(() => db.insert(statuses).values(status).run()).toThrow(/UNIQUE/);
		expect(db.select().from(statuses).where(eq(statuses.key, "fixed")).all()).toHaveLength(2);
	});

	it("refuse a locked status that counts as done or is resolved, a resolved one not done, and an unknown colour", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);
		const insert = (values: Partial<typeof statuses.$inferInsert>) =>
			db
				.insert(statuses)
				.values({ projectId, key: "x", color: "grey", position: 7, isDone: false, isLocked: false, ...values })
				.run();
		db.update(statuses).set({ isResolved: false }).where(eq(statuses.projectId, projectId)).run();

		expect(() => insert({ isDone: true, isLocked: true })).toThrow(/CHECK/);
		expect(() => insert({ isDone: true, isLocked: true, isResolved: true })).toThrow(/CHECK/);
		expect(() => insert({ isResolved: true })).toThrow(/CHECK/);
		expect(() =>
			db.$client
				.prepare(
					`INSERT INTO statuses (project_id, key, color, position, is_done, is_locked) VALUES (${projectId}, 'x', 'pink', 7, 0, 0)`,
				)
				.run(),
		).toThrow(/CHECK/);
	});

	it("keep at most one resolved status per project", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);
		addProject(db, "Other");

		expect(() =>
			db
				.update(statuses)
				.set({ isResolved: true })
				.where(and(eq(statuses.projectId, projectId), eq(statuses.key, "wont_fix")))
				.run(),
		).toThrow(/UNIQUE/);
	});

	it("go with their project", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);
		addReport(db, { projectId, status: "fixed" });

		db.delete(projects).where(eq(projects.id, projectId)).run();

		expect(db.select().from(statuses).all()).toEqual([]);
		expect(db.select().from(priorities).all()).toEqual([]);
	});
});

describe("priorities", () => {
	it("start lowest first in every new project, with normal as the default", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);

		expect(prioritiesOf(db, projectId)).toEqual([
			{ projectId, key: "low", label: null, color: "grey", position: 0, isDefault: false },
			{ projectId, key: "normal", label: null, color: "grey", position: 1, isDefault: true },
			{ projectId, key: "high", label: null, color: "orange", position: 2, isDefault: false },
			{ projectId, key: "critical", label: null, color: "red", position: 3, isDefault: false },
		]);
	});

	it("keep at most one default per project", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);
		addProject(db, "Other");

		expect(() =>
			db
				.update(priorities)
				.set({ isDefault: true })
				.where(and(eq(priorities.projectId, projectId), eq(priorities.key, "high")))
				.run(),
		).toThrow(/UNIQUE/);
	});
});

describe("reports", () => {
	it("stores a report as new, without screenshot, e-mail, assignee or dates", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);

		expect(addReport(db, { projectId })).toEqual({
			id: expect.any(Number),
			projectId,
			number: 1,
			createdAt: expect.any(Date),
			description: "The button does nothing",
			pageUrl: "https://example.com/contact",
			context: CONTEXT,
			hasScreenshot: false,
			reporterEmailEnc: null,
			reporterEmailHash: null,
			status: "new",
			priority: "normal",
			assigneeId: null,
			seenAt: null,
			statusChangedAt: null,
			doneAt: null,
			boardPosition: 0,
			screenshotRemovedAt: null,
			reporterEmailRemovedAt: null,
			anonymisedAt: null,
		});
	});

	it("numbers reports per project: the same number in two projects, never twice in one", () => {
		const { db } = testDatabase();
		const a = addProject(db, "A");
		const b = addProject(db, "B");
		addReport(db, { projectId: a });
		addReport(db, { projectId: b });

		expect(() => addReport(db, { projectId: a })).toThrow(/UNIQUE/);
	});

	it("refuses a status or priority that is not one of its project's", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);
		const other = addProject(db, "Other");
		db.insert(statuses)
			.values({ projectId: other, key: "blocked", color: "red", position: 7, isDone: false, isLocked: false })
			.run();
		db.insert(priorities)
			.values({ projectId: other, key: "urgent", color: "red", position: 4, isDefault: false })
			.run();

		expect(() => addReport(db, { projectId, status: "lost" })).toThrow(/FOREIGN KEY/);
		expect(() => addReport(db, { projectId, status: "blocked" })).toThrow(/FOREIGN KEY/);
		expect(() => addReport(db, { projectId, priority: "urgent" })).toThrow(/FOREIGN KEY/);
		expect(addReport(db, { projectId: other, status: "blocked", priority: "urgent" })).toMatchObject({
			status: "blocked",
		});
	});

	it("keeps the encrypted e-mail and its hash together", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);

		expect(() => addReport(db, { projectId, reporterEmailEnc: "v1.abc" })).toThrow(/CHECK/);
		expect(() => addReport(db, { projectId, reporterEmailHash: "ab12" })).toThrow(/CHECK/);
		expect(addReport(db, { projectId, reporterEmailEnc: "v1.abc", reporterEmailHash: "ab12" })).toMatchObject({
			reporterEmailHash: "ab12",
		});
	});

	it("keeps a report when its assignee is deleted", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);
		const report = addReport(db, { projectId, assigneeId: addUser(db, "ines") });

		db.delete(user).where(eq(user.id, "ines")).run();

		expect(db.select().from(reports).get()).toMatchObject({ id: report.id, assigneeId: null });
	});

	it("never reuses the id of a deleted report, so a screenshot file never points at a newer one", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);
		const first = addReport(db, { projectId });
		db.delete(reports).where(eq(reports.id, first.id)).run();

		expect(addReport(db, { projectId, number: 2 }).id).toBeGreaterThan(first.id);
	});

	it("goes with its project, with its activity", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);
		const report = addReport(db, { projectId });
		db.insert(reportActivity).values({ reportId: report.id, kind: "created" }).run();

		db.delete(projects).where(eq(projects.id, projectId)).run();

		expect(db.select().from(reports).all()).toEqual([]);
		expect(db.select().from(reportActivity).all()).toEqual([]);
	});

	it("refuses to delete a status or a priority that reports still use", () => {
		const { db } = testDatabase();
		addReport(db, { projectId: addProject(db), status: "confirmed", priority: "high" });

		expect(() => db.delete(statuses).where(eq(statuses.key, "confirmed")).run()).toThrow(/FOREIGN KEY/);
		expect(() => db.delete(priorities).where(eq(priorities.key, "high")).run()).toThrow(/FOREIGN KEY/);
		db.delete(statuses).where(eq(statuses.key, "in_progress")).run();
	});
});

describe("report_activity", () => {
	it("stores an entry with its time and no author, values or body by default", () => {
		const { db } = testDatabase();
		const report = addReport(db, { projectId: addProject(db) });

		expect(db.insert(reportActivity).values({ reportId: report.id, kind: "created" }).returning().get()).toEqual({
			id: expect.any(Number),
			reportId: report.id,
			at: expect.any(Date),
			userId: null,
			kind: "created",
			fromValue: null,
			toValue: null,
			body: null,
			editedAt: null,
		});
	});

	it("refuses an unknown kind", () => {
		const { db } = testDatabase();
		const report = addReport(db, { projectId: addProject(db) });

		expect(() =>
			db.$client.prepare("INSERT INTO report_activity (report_id, kind) VALUES (?, 'opened')").run(report.id),
		).toThrow(/CHECK/);
	});

	it("keeps an entry when its author is deleted", () => {
		const { db } = testDatabase();
		const report = addReport(db, { projectId: addProject(db) });
		const userId = addUser(db, "ines");
		db.insert(reportActivity)
			.values({ reportId: report.id, userId, kind: "status", fromValue: "new", toValue: "seen" })
			.run();

		db.delete(user).where(eq(user.id, userId)).run();

		expect(db.select().from(reportActivity).get()).toMatchObject({ userId: null, toValue: "seen" });
	});
});

describe("note_mentions", () => {
	it("go with their note, and with the person mentioned", () => {
		const { db } = testDatabase();
		const report = addReport(db, { projectId: addProject(db) });
		const note = (body: string) =>
			db.insert(reportActivity).values({ reportId: report.id, kind: "note", body }).returning().get().id;
		const first = note("@ines @omar look");
		const second = note("@ines again");
		db.insert(noteMentions)
			.values([
				{ activityId: first, userId: addUser(db, "ines") },
				{ activityId: first, userId: addUser(db, "omar") },
				{ activityId: second, userId: "ines" },
			])
			.run();

		db.delete(reportActivity).where(eq(reportActivity.id, first)).run();
		db.delete(user).where(eq(user.id, "ines")).run();

		expect(db.select().from(noteMentions).all()).toEqual([]);
		expect(() => db.insert(noteMentions).values({ activityId: second, userId: "nobody" }).run()).toThrow(/FOREIGN KEY/);
	});
});

describe("upgrading a Hub 2 database", () => {
	it("keeps its projects and gives them the report tables with their default lists", () => {
		const dataDir = tempDataDir();
		const hub2 = openDatabase(dataDir, migrationsUpTo("0002_delete_accounts"));
		// Plain SQL: the Drizzle schema has columns that later migrations add.
		const projectId = Number(
			hub2.$client.prepare("INSERT INTO projects (name, color, public_key) VALUES ('Site', 'purple', 'pk_site')").run()
				.lastInsertRowid,
		);
		hub2.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);

		expect(db.select({ id: projects.id }).from(projects).all()).toEqual([{ id: projectId }]);
		expect(statusesOf(db, projectId)).toHaveLength(7);
		expect(prioritiesOf(db, projectId)).toHaveLength(4);
		expect(addReport(db, { projectId })).toMatchObject({ projectId, status: "new" });
		db.$client.close();
	});
});
