import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { type HubDatabase, openDatabase } from "../src/server/db/database.js";
import { migrationsFolder, migrationsUpTo, tempDataDir } from "./helpers.js";

/** A Hub 4 (0005_search) database built by `prepare`, upgraded to the current migrations. */
function upgraded(prepare: (sqlite: Database.Database) => void): { db: HubDatabase; dataDir: string } {
	const dataDir = tempDataDir();
	const before = openDatabase(dataDir, migrationsUpTo("0005_search"));
	prepare(before.$client);
	before.$client.close();
	const db = openDatabase(dataDir, migrationsFolder);
	return { db, dataDir };
}

const rows = (db: HubDatabase, query: string) => db.$client.prepare(query).all();

// Two projects, a renamed and a custom status, reports in several statuses, their history, and a deleted report.
function hub4(sqlite: Database.Database): void {
	sqlite.exec(`
		INSERT INTO projects (name, color, public_key) VALUES ('Shop', 'purple', 'pk_shop'), ('Blog', 'green', 'pk_blog');
		INSERT INTO user (id, name, email, role) VALUES ('ada', 'Ada', 'ada@example.com', 'admin');
		UPDATE statuses SET label = 'Accepted', color = 'green' WHERE key = 'confirmed';
		INSERT INTO statuses (key, label, color, position, is_done, is_locked) VALUES ('waiting', 'Waiting', 'orange', 7, 0, 0);
		UPDATE priorities SET label = 'Urgent' WHERE key = 'critical';
		INSERT INTO reports (project_id, number, created_at, description, page_url, context_json, status, priority, assignee_id, status_changed_at, done_at)
			VALUES (1, 1, 1000, 'Pay button broken', 'https://shop.example.com/cart', '{}', 'fixed', 'critical', 'ada', 2000, 2000),
				(1, 2, 1100, 'Typo on the about page', 'https://shop.example.com/about', '{}', 'waiting', 'low', NULL, 2100, NULL),
				(2, 1, 1200, 'Blurry logo', 'https://blog.example.com/', '{}', 'new', 'normal', NULL, NULL, NULL),
				(2, 2, 1300, 'Removed before the upgrade', 'https://blog.example.com/old', '{}', 'new', 'normal', NULL, NULL, NULL);
		DELETE FROM reports WHERE id = 4;
		INSERT INTO report_activity (report_id, at, user_id, kind, from_value, to_value, body)
			VALUES (1, 1000, NULL, 'created', NULL, NULL, NULL),
				(1, 2000, 'ada', 'status', 'new', 'fixed', NULL),
				(1, 2500, 'ada', 'note', NULL, NULL, 'Deployed on Monday.'),
				(3, 1200, NULL, 'created', NULL, NULL, NULL);`);
}

describe("migration 0006_project_tracker", () => {
	it("copies the hub-wide lists into every project, with fixed as the resolved status", () => {
		const { db } = upgraded(hub4);

		const statuses = rows(
			db,
			"SELECT project_id, key, label, color, position, is_done, is_locked, is_resolved FROM statuses ORDER BY project_id, position",
		);
		const expected = (projectId: number) => [
			{
				project_id: projectId,
				key: "new",
				label: null,
				color: "purple",
				position: 0,
				is_done: 0,
				is_locked: 1,
				is_resolved: 0,
			},
			{
				project_id: projectId,
				key: "seen",
				label: null,
				color: "grey",
				position: 1,
				is_done: 0,
				is_locked: 1,
				is_resolved: 0,
			},
			{
				project_id: projectId,
				key: "confirmed",
				label: "Accepted",
				color: "green",
				position: 2,
				is_done: 0,
				is_locked: 0,
				is_resolved: 0,
			},
			{
				project_id: projectId,
				key: "in_progress",
				label: null,
				color: "purple",
				position: 3,
				is_done: 0,
				is_locked: 0,
				is_resolved: 0,
			},
			{
				project_id: projectId,
				key: "fixed",
				label: null,
				color: "green",
				position: 4,
				is_done: 1,
				is_locked: 0,
				is_resolved: 1,
			},
			{
				project_id: projectId,
				key: "wont_fix",
				label: null,
				color: "grey",
				position: 5,
				is_done: 1,
				is_locked: 0,
				is_resolved: 0,
			},
			{
				project_id: projectId,
				key: "duplicate",
				label: null,
				color: "grey",
				position: 6,
				is_done: 1,
				is_locked: 0,
				is_resolved: 0,
			},
			{
				project_id: projectId,
				key: "waiting",
				label: "Waiting",
				color: "orange",
				position: 7,
				is_done: 0,
				is_locked: 0,
				is_resolved: 0,
			},
		];
		expect(statuses).toEqual([...expected(1), ...expected(2)]);
		expect(
			rows(db, "SELECT project_id, key, label, position, is_default FROM priorities ORDER BY project_id, position"),
		).toEqual(
			[1, 2].flatMap((projectId) => [
				{ project_id: projectId, key: "low", label: null, position: 0, is_default: 0 },
				{ project_id: projectId, key: "normal", label: null, position: 1, is_default: 1 },
				{ project_id: projectId, key: "high", label: null, position: 2, is_default: 0 },
				{ project_id: projectId, key: "critical", label: "Urgent", position: 3, is_default: 0 },
			]),
		);
		db.$client.close();
	});

	it("keeps every report and history entry, numbers the board newest first, and checks the foreign keys", () => {
		const { db, dataDir } = upgraded(hub4);

		expect(
			rows(
				db,
				"SELECT id, project_id, number, status, priority, assignee_id, done_at, board_position FROM reports ORDER BY id",
			),
		).toEqual([
			{
				id: 1,
				project_id: 1,
				number: 1,
				status: "fixed",
				priority: "critical",
				assignee_id: "ada",
				done_at: 2000,
				board_position: -1,
			},
			{
				id: 2,
				project_id: 1,
				number: 2,
				status: "waiting",
				priority: "low",
				assignee_id: null,
				done_at: null,
				board_position: -2,
			},
			{
				id: 3,
				project_id: 2,
				number: 1,
				status: "new",
				priority: "normal",
				assignee_id: null,
				done_at: null,
				board_position: -3,
			},
		]);
		expect(
			rows(db, "SELECT id, report_id, user_id, kind, to_value, body, edited_at FROM report_activity ORDER BY id"),
		).toEqual([
			{ id: 1, report_id: 1, user_id: null, kind: "created", to_value: null, body: null, edited_at: null },
			{ id: 2, report_id: 1, user_id: "ada", kind: "status", to_value: "fixed", body: null, edited_at: null },
			{
				id: 3,
				report_id: 1,
				user_id: "ada",
				kind: "note",
				to_value: null,
				body: "Deployed on Monday.",
				edited_at: null,
			},
			{ id: 4, report_id: 3, user_id: null, kind: "created", to_value: null, body: null, edited_at: null },
		]);
		expect(db.$client.pragma("foreign_key_check")).toEqual([]);
		expect(db.$client.pragma("foreign_keys", { simple: true })).toBe(1);
		expect(readdirSync(join(dataDir, "backups"))).toHaveLength(1);
		db.$client.close();
	});

	it("never gives a new report the id of one deleted before the upgrade", () => {
		const { db } = upgraded(hub4);

		const id = db.$client
			.prepare(
				"INSERT INTO reports (project_id, number, description, page_url, context_json, priority) VALUES (2, 3, 'Later', 'https://blog.example.com/', '{}', 'normal') RETURNING id",
			)
			.pluck()
			.get();

		expect(id).toBe(5);
		db.$client.close();
	});

	it("keeps the search index, and indexes the reports added afterwards", () => {
		const { db } = upgraded(hub4);
		const matches = (query: string) =>
			db.$client.prepare("SELECT rowid FROM reports_fts WHERE reports_fts MATCH ? ORDER BY rowid").pluck().all(query);

		db.$client
			.prepare(
				"INSERT INTO reports (project_id, number, description, page_url, context_json, priority) VALUES (2, 3, 'Broken footer', 'https://blog.example.com/', '{}', 'normal')",
			)
			.run();
		db.$client.exec("UPDATE reports SET description = 'Missing logo' WHERE id = 3");

		expect(matches('"pay"')).toEqual([1]);
		expect(matches('"footer"')).toEqual([5]);
		expect(matches('"logo"')).toEqual([3]);
		expect(matches('"blurry"')).toEqual([]);
		db.$client.prepare("INSERT INTO reports_fts (reports_fts, rank) VALUES ('integrity-check', 1)").run();
		db.$client.close();
	});

	it("makes fixed done again when no status was, and dates its reports done", () => {
		const { db } = upgraded((sqlite) => {
			hub4(sqlite);
			sqlite.exec("UPDATE reports SET done_at = NULL; UPDATE statuses SET is_done = 0;");
		});

		expect(rows(db, "SELECT key FROM statuses WHERE project_id = 1 AND is_done")).toEqual([{ key: "fixed" }]);
		expect(rows(db, "SELECT key FROM statuses WHERE is_resolved ORDER BY project_id")).toEqual([
			{ key: "fixed" },
			{ key: "fixed" },
		]);
		expect(rows(db, "SELECT id, done_at FROM reports WHERE done_at IS NOT NULL")).toEqual([{ id: 1, done_at: 2000 }]);
		db.$client.close();
	});

	it("brings fixed back, last and resolved, when no status was done and fixed was gone", () => {
		const { db } = upgraded((sqlite) => {
			hub4(sqlite);
			sqlite.exec(`
				UPDATE reports SET status = 'waiting', done_at = NULL WHERE id = 1;
				DELETE FROM statuses WHERE key IN ('fixed', 'wont_fix', 'duplicate');`);
		});

		expect(
			rows(db, "SELECT project_id, key, position, is_done, is_resolved FROM statuses WHERE key = 'fixed'"),
		).toEqual([
			{ project_id: 1, key: "fixed", position: 8, is_done: 1, is_resolved: 1 },
			{ project_id: 2, key: "fixed", position: 8, is_done: 1, is_resolved: 1 },
		]);
		db.$client.close();
	});

	it("leaves the lists empty on a hub without projects", () => {
		const { db, dataDir } = upgraded(() => {});

		expect(rows(db, "SELECT * FROM statuses")).toEqual([]);
		expect(rows(db, "SELECT * FROM priorities")).toEqual([]);
		expect(existsSync(join(dataDir, "backups"))).toBe(true);
		db.$client.close();
	});
});
