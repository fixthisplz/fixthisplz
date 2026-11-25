import type { ReportContext } from "@fixthisplz/schema";
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { type HubDatabase, openDatabase } from "../src/server/db/database.js";
import { priorities, projects, reportActivity, reports, statuses, user } from "../src/server/db/schema/index.js";
import { migrationsFolder, migrationsUpTo, tempDataDir, testDatabase } from "./helpers.js";

const CONTEXT = { schema_version: 1, url: "https://example.com/contact" } as unknown as ReportContext;

function addProject(db: HubDatabase, name = "Site"): number {
	return db
		.insert(projects)
		.values({ name, color: "purple", publicKey: `pk_${name}` })
		.returning({ id: projects.id })
		.get().id;
}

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
	it("are seeded with the plugin's defaults, in order, new and seen locked and the last three done", () => {
		const { db } = testDatabase();

		expect(db.select().from(statuses).orderBy(asc(statuses.position)).all()).toEqual([
			{ key: "new", label: null, color: "purple", position: 0, isDone: false, isLocked: true },
			{ key: "seen", label: null, color: "grey", position: 1, isDone: false, isLocked: true },
			{ key: "confirmed", label: null, color: "orange", position: 2, isDone: false, isLocked: false },
			{ key: "in_progress", label: null, color: "purple", position: 3, isDone: false, isLocked: false },
			{ key: "fixed", label: null, color: "green", position: 4, isDone: true, isLocked: false },
			{ key: "wont_fix", label: null, color: "grey", position: 5, isDone: true, isLocked: false },
			{ key: "duplicate", label: null, color: "grey", position: 6, isDone: true, isLocked: false },
		]);
	});

	it("refuses a locked status that counts as done, and an unknown colour", () => {
		const { db } = testDatabase();

		expect(() =>
			db.insert(statuses).values({ key: "gone", color: "grey", position: 7, isDone: true, isLocked: true }).run(),
		).toThrow(/CHECK/);
		expect(() =>
			db.$client
				.prepare("INSERT INTO statuses (key, color, position, is_done, is_locked) VALUES ('x', 'pink', 7, 0, 0)")
				.run(),
		).toThrow(/CHECK/);
	});
});

describe("priorities", () => {
	it("are seeded lowest first, with normal as the default", () => {
		const { db } = testDatabase();

		expect(db.select().from(priorities).orderBy(asc(priorities.position)).all()).toEqual([
			{ key: "low", label: null, color: "grey", position: 0, isDefault: false },
			{ key: "normal", label: null, color: "grey", position: 1, isDefault: true },
			{ key: "high", label: null, color: "orange", position: 2, isDefault: false },
			{ key: "critical", label: null, color: "red", position: 3, isDefault: false },
		]);
	});

	it("keeps at most one default", () => {
		const { db } = testDatabase();

		expect(() => db.update(priorities).set({ isDefault: true }).where(eq(priorities.key, "high")).run()).toThrow(
			/UNIQUE/,
		);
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

	it("refuses an unknown status or priority", () => {
		const { db } = testDatabase();
		const projectId = addProject(db);

		expect(() => addReport(db, { projectId, status: "lost" })).toThrow(/FOREIGN KEY/);
		expect(() => addReport(db, { projectId, priority: "urgent" })).toThrow(/FOREIGN KEY/);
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

describe("upgrading a Hub 2 database", () => {
	it("keeps its projects and adds the report tables with their defaults", () => {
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
		expect(db.select().from(statuses).all()).toHaveLength(7);
		expect(db.select().from(priorities).all()).toHaveLength(4);
		expect(addReport(db, { projectId })).toMatchObject({ projectId, status: "new" });
		db.$client.close();
	});
});
