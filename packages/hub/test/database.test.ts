import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_MASKED_PARAMS } from "@fixthisplz/schema";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { DATABASE_FILE, isDatabaseReady, openDatabase } from "../src/server/db/database.js";
import { projects, settings } from "../src/server/db/schema/index.js";
import { migrationsFolder, migrationsUpTo, tempDataDir, testDatabase } from "./helpers.js";

const tablesOf = (sqlite: Database.Database) =>
	sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all() as string[];

const backupsOf = (dataDir: string) =>
	existsSync(join(dataDir, "backups")) ? readdirSync(join(dataDir, "backups")) : [];

describe("openDatabase", () => {
	it("creates the database in the data folder with every base table", () => {
		const { db, dataDir } = testDatabase();

		expect(existsSync(join(dataDir, DATABASE_FILE))).toBe(true);
		expect(tablesOf(db.$client)).toEqual(
			expect.arrayContaining(["account", "schema_version", "session", "settings", "user", "verification"]),
		);
	});

	it("creates the data folder when it is missing", () => {
		const dataDir = join(tempDataDir(), "data");

		openDatabase(dataDir, migrationsFolder).$client.close();

		expect(existsSync(join(dataDir, DATABASE_FILE))).toBe(true);
	});

	it("turns on WAL mode and foreign keys", () => {
		const { db } = testDatabase();

		expect(db.$client.pragma("journal_mode", { simple: true })).toBe("wal");
		expect(db.$client.pragma("foreign_keys", { simple: true })).toBe(1);
	});

	it("adds the hub's fields to Better Auth's user table", () => {
		const { db } = testDatabase();
		const columns = db.$client.pragma("table_info(user)") as { name: string; notnull: number }[];

		expect(columns).toEqual(expect.arrayContaining([expect.objectContaining({ name: "role", notnull: 1 })]));
		expect(columns.map((column) => column.name)).not.toContain("disabled_at");
	});

	it("stores settings as JSON values", () => {
		const { db } = testDatabase();

		db.insert(settings)
			.values({ key: "hub_name", value: { name: "Bugs" } })
			.run();

		expect(db.select().from(settings).all()).toEqual([{ key: "hub_name", value: { name: "Bugs" } }]);
	});

	it("does not back up a database it creates", () => {
		const { dataDir } = testDatabase();

		expect(backupsOf(dataDir)).toEqual([]);
	});

	it("copies an existing database to backups/ before migrating it", () => {
		const dataDir = tempDataDir();
		const existing = new Database(join(dataDir, DATABASE_FILE));
		existing.exec("CREATE TABLE before_migration (value TEXT); INSERT INTO before_migration VALUES ('kept');");
		existing.close();

		openDatabase(dataDir, migrationsFolder).$client.close();

		const backups = backupsOf(dataDir);
		expect(backups).toHaveLength(1);
		const backup = new Database(join(dataDir, "backups", backups[0] as string), { readonly: true });
		expect(tablesOf(backup)).toEqual(["before_migration"]);
		expect(backup.prepare("SELECT value FROM before_migration").pluck().get()).toBe("kept");
		backup.close();
	});

	it("does not back up a database that is already up to date", () => {
		const dataDir = tempDataDir();
		openDatabase(dataDir, migrationsFolder).$client.close();

		openDatabase(dataDir, migrationsFolder).$client.close();

		expect(backupsOf(dataDir)).toEqual([]);
	});
});

describe("migration 0004_masking", () => {
	it("gives the projects of a Hub 3 database masking on, with the suggested words", () => {
		const dataDir = tempDataDir();
		const before = openDatabase(dataDir, migrationsUpTo("0003_reports"));
		before.$client.prepare("INSERT INTO projects (name, color, public_key) VALUES ('Shop', 'purple', 'pk_shop')").run();
		before.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);

		expect(db.select({ enabled: projects.maskingEnabled, keys: projects.maskedParams }).from(projects).all()).toEqual([
			{ enabled: true, keys: [...DEFAULT_MASKED_PARAMS] },
		]);
		db.$client.close();
	});
});

describe("isDatabaseReady", () => {
	it("is true once the database is open and migrated", () => {
		const { db } = testDatabase();

		expect(isDatabaseReady(db, migrationsFolder)).toBe(true);
	});

	it("is false when a migration is not applied", () => {
		const { db } = testDatabase();
		db.$client.exec("DELETE FROM schema_version");

		expect(isDatabaseReady(db, migrationsFolder)).toBe(false);
	});

	it("is false once the database is closed", () => {
		const { db } = testDatabase();
		db.$client.close();

		expect(isDatabaseReady(db, migrationsFolder)).toBe(false);
	});
});
