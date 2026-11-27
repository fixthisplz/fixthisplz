import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { type BetterSQLite3Database, drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import * as schema from "./schema/index.js";

/** The database file, in the data folder (spec §4). */
export const DATABASE_FILE = "fixthisplz.db";

/** The folder of the backups, in the data folder (spec §12): the copies made before a migration, and `backups.ts`'s. */
export const BACKUPS_FOLDER = "backups";

/** Drizzle Kit's record of the applied migrations (also set in drizzle.config.ts). */
const MIGRATIONS_TABLE = "schema_version";

export type HubDatabase = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/**
 * Opens `<dataDir>/fixthisplz.db` (creating the folder and the file when missing) in WAL mode with foreign keys on, then applies the pending migrations in one
 * transaction, after copying an existing database to `backups/` (spec §12). The migrations run with foreign keys off, as
 * SQLite's table rebuilds need (dropping a rebuilt table would otherwise cascade), and are checked afterwards: a
 * migration that leaves a broken reference throws, and the backup stays.
 */
export function openDatabase(dataDir: string, migrationsFolder: string): HubDatabase {
	const file = join(dataDir, DATABASE_FILE);
	const existed = existsSync(file);
	mkdirSync(dataDir, { recursive: true });
	const sqlite = new Database(file);
	sqlite.pragma("journal_mode = WAL");
	// Deleted rows are overwritten with zeros, so erased data does not stay in free pages (spec §11).
	sqlite.pragma("secure_delete = ON");

	if (existed && pendingMigrations(sqlite, migrationsFolder) > 0) backUp(sqlite, dataDir);
	const db = drizzle({ client: sqlite, schema });
	sqlite.pragma("foreign_keys = OFF");
	migrate(db, { migrationsFolder, migrationsTable: MIGRATIONS_TABLE });
	const broken = sqlite.pragma("foreign_key_check") as unknown[];
	if (broken.length > 0) throw new Error(`The migrations broke foreign keys: ${JSON.stringify(broken)}`);
	sqlite.pragma("foreign_keys = ON");
	return db;
}

/**
 * Moves the WAL's pages into the database file and empties the WAL (`TRUNCATE`), so what a retention run or an
 * erasure deleted is gone from both files (spec §11).
 */
export function checkpoint(db: HubDatabase): void {
	db.$client.pragma("wal_checkpoint(TRUNCATE)");
}

/** How many migrations the hub ships: read once at start, for the readiness check (spec §12). */
export function shippedMigrations(migrationsFolder: string): number {
	return readMigrationFiles({ migrationsFolder }).length;
}

/** How many migrations the database recorded as applied; throws once it is closed. */
export function appliedMigrations(db: HubDatabase): number {
	return Number(db.$client.prepare(`SELECT count(*) FROM "${MIGRATIONS_TABLE}"`).pluck().get());
}

// Drizzle applies the migrations created after the last one it recorded; this counts them the same way.
function pendingMigrations(sqlite: Database.Database, migrationsFolder: string): number {
	const recorded = sqlite
		.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
		.get(MIGRATIONS_TABLE);
	const last = recorded
		? Number(sqlite.prepare(`SELECT max(created_at) FROM "${MIGRATIONS_TABLE}"`).pluck().get() ?? 0)
		: 0;
	return readMigrationFiles({ migrationsFolder }).filter((migration) => migration.folderMillis > last).length;
}

// VACUUM INTO writes a consistent copy that includes what is still in the WAL file, unlike a file copy. The daily
// maintenance keeps the newest of these copies (`pruneBackups()`).
function backUp(sqlite: Database.Database, dataDir: string): void {
	const folder = join(dataDir, BACKUPS_FOLDER);
	mkdirSync(folder, { recursive: true });
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	sqlite.prepare("VACUUM INTO ?").run(join(folder, `before-migration-${stamp}.db`));
}
