import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statfsSync, statSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { BackupFile, BackupKind, BackupStatus, LastBackup } from "../shared/backups.js";
import type { BackupSettings } from "../shared/settings-values.js";
import { recordAudit } from "./audit.js";
import { BACKUPS_FOLDER, type HubDatabase } from "./db/database.js";
import { auditLog, jobs } from "./db/schema/index.js";
import { enqueue } from "./jobs/queue.js";
import { nextMaintenance } from "./jobs/recurring.js";
import type { JobHandlers } from "./jobs/worker.js";
import { describeError, type Log } from "./log.js";
import { readBackupSettings, readDeliverySettings } from "./settings.js";

/** The names of the backup files, the only ones the routes serve or delete (spec §12). */
export const BACKUP_NAME = /^(fixthisplz-\d{4}-\d{2}-\d{2}(-\d{6}-manual)?|before-migration-[0-9T-]+Z?)\.db$/;

/** The free space a backup needs, as a multiple of the database's size. */
const BACKUP_FREE_SPACE_FACTOR = 2;

/** The dedupe key of Back up now's job, so one waits at a time. */
const BACKUP_JOB_KEY = "backup:run";

const MB = 1024 * 1024;

// The databases a backup is being written for, so one runs at a time.
const running = new WeakSet<Database.Database>();

/** What a backup needs: the database, the data folder, the log. */
export interface BackupDeps {
	db: HubDatabase;
	dataDir: string;
	log: Log;
}

/** The name of a daily backup (`fixthisplz-<day>.db`) or of Back up now's (`…-<time>-manual.db`), in UTC. */
export function backupName(kind: "daily" | "manual", now: Date): string {
	const [day = "", time = ""] = now.toISOString().split("T");
	return kind === "daily"
		? `fixthisplz-${day}.db`
		: `fixthisplz-${day}-${time.slice(0, 8).replaceAll(":", "")}-manual.db`;
}

function kindOf(name: string): BackupKind {
	if (name.startsWith("before-migration-")) return "before-migration";
	return name.endsWith("-manual.db") ? "manual" : "daily";
}

/** The free space of the data folder's disk, in bytes. */
export function freeBytes(dataDir: string): number {
	const disk = statfsSync(dataDir);
	return disk.bavail * disk.bsize;
}

// Why a backup failed, for the audit and Settings: never a path, which the errors of the file system hold.
function reasonOf(error: unknown): string {
	if (error instanceof CheckFailed) return "The copy did not pass its check";
	const code = (error as { code?: unknown }).code;
	return typeof code === "string" ? `The copy failed (${code})` : "The copy failed";
}

class CheckFailed extends Error {}

/**
 * Writes the backup `name` in `backups/` (spec §12): with SQLite's online backup, page by page, so requests go on;
 * into a temporary file checked with `quick_check`, set to `0600`, then renamed; first removes the temporary file a
 * backup cut short left. Skipped when the free space is under
 * twice the database's size. Audited `backup.created` or `backup.failed` (by System); `busy` while another runs.
 */
export async function runBackup(
	{ db, dataDir, log }: BackupDeps,
	name: string,
	now: Date,
): Promise<"created" | "failed" | "busy"> {
	if (running.has(db.$client)) return "busy";
	running.add(db.$client);
	const kind = kindOf(name);
	const target = { kind: "backup", id: name };
	const failed = (reason: string) => {
		recordAudit(db, { actor: null, action: "backup.failed", target, data: { name, kind, reason } }, now);
		return "failed" as const;
	};
	try {
		const folder = join(dataDir, BACKUPS_FOLDER);
		mkdirSync(folder, { recursive: true });
		// One backup runs at a time, so a temporary file already there is one a stopped hub cut short: it would keep
		// a copy of the database nobody sees or prunes.
		for (const name of readdirSync(folder)) if (name.endsWith(".db.tmp")) rmSync(join(folder, name), { force: true });
		const size =
			Number(db.$client.pragma("page_count", { simple: true })) *
			Number(db.$client.pragma("page_size", { simple: true }));
		if (freeBytes(dataDir) < BACKUP_FREE_SPACE_FACTOR * size) return failed("Not enough disk space");
		const temporary = join(folder, `${name}.tmp`);
		try {
			await db.$client.backup(temporary);
			// A file on its own, without the WAL's files beside it, as a restore copies it.
			const copy = new Database(temporary, { fileMustExist: true });
			try {
				copy.pragma("journal_mode = DELETE");
				if (copy.pragma("quick_check", { simple: true }) !== "ok") throw new CheckFailed();
			} finally {
				copy.close();
			}
			chmodSync(temporary, 0o600);
			renameSync(temporary, join(folder, name));
		} catch (error) {
			rmSync(temporary, { force: true });
			log({ level: "error", message: "backup failed", error: describeError(error) });
			return failed(reasonOf(error));
		}
		const sizeBytes = statSync(join(folder, name)).size;
		recordAudit(db, { actor: null, action: "backup.created", target, data: { name, kind, sizeBytes } }, now);
		return "created";
	} finally {
		running.delete(db.$client);
	}
}

/** The backup files, newest first. */
export function listBackups(dataDir: string): BackupFile[] {
	const folder = join(dataDir, BACKUPS_FOLDER);
	if (!existsSync(folder)) return [];
	return readdirSync(folder)
		.filter((name) => BACKUP_NAME.test(name))
		.map((name) => {
			const stats = statSync(join(folder, name));
			return { name, kind: kindOf(name), at: stats.mtime.toISOString(), sizeBytes: stats.size };
		})
		.sort((a, b) => b.at.localeCompare(a.at) || b.name.localeCompare(a.name));
}

/**
 * Keeps the newest daily backups and before-migration copies by their counts (Settings → Backups; `null` keeps them
 * all), newest by name, which holds their time; manual backups stay until an admin deletes them. Answers how many went.
 */
export function pruneBackups(dataDir: string, settings: BackupSettings): number {
	const kept: Record<BackupKind, number | null> = {
		daily: settings.dailyKept,
		"before-migration": settings.beforeMigrationKept,
		manual: null,
	};
	const names = listBackups(dataDir)
		.map(({ name }) => name)
		.sort()
		.reverse();
	let removed = 0;
	for (const kind of ["daily", "before-migration"] as const) {
		const count = kept[kind];
		if (count === null) continue;
		for (const name of names.filter((name) => kindOf(name) === kind).slice(count)) {
			rmSync(join(dataDir, BACKUPS_FOLDER, name));
			removed++;
		}
	}
	return removed;
}

/** The path of the backup `name`; undefined for a name that is not a backup's, or a backup that does not exist. */
export function backupFile(dataDir: string, name: string): string | undefined {
	if (!BACKUP_NAME.test(name)) return undefined;
	const path = join(dataDir, BACKUPS_FOLDER, name);
	return existsSync(path) ? path : undefined;
}

/** Deletes the backup `name`; false when there is none (`backupFile()`). */
export function deleteBackup(dataDir: string, name: string): boolean {
	const path = backupFile(dataDir, name);
	if (!path) return false;
	rmSync(path);
	return true;
}

/** The last backup run, from the audit: not stored again (spec §12). */
export function lastBackup(db: HubDatabase): LastBackup | null {
	const entry = db
		.select()
		.from(auditLog)
		.where(inArray(auditLog.action, ["backup.created", "backup.failed"]))
		.orderBy(desc(auditLog.at), desc(auditLog.id))
		.limit(1)
		.get();
	if (!entry) return null;
	const { name, reason } = entry.data;
	return {
		at: entry.at.toISOString(),
		result: entry.action === "backup.created" ? "created" : "failed",
		name: typeof name === "string" ? name : null,
		error: typeof reason === "string" ? reason : null,
	};
}

/** Where the backups stand: the last run, the next daily one (null while it is off), the free space and its warning. */
export function backupStatus(db: HubDatabase, dataDir: string, now: Date): BackupStatus {
	const settings = readBackupSettings(db);
	const free = freeBytes(dataDir);
	return {
		last: lastBackup(db),
		nextAt: settings.enabled ? nextMaintenance(now, readDeliverySettings(db).maintenanceHourUtc).toISOString() : null,
		freeBytes: free,
		lowDisk: free < settings.lowDiskWarningMb * MB,
	};
}

/** Whether a backup is being written, or Back up now's job waits: Back up now is refused meanwhile. */
export function isBackupBusy(db: HubDatabase): boolean {
	if (running.has(db.$client)) return true;
	return (
		db
			.select({ id: jobs.id })
			.from(jobs)
			.where(and(eq(jobs.dedupeKey, BACKUP_JOB_KEY), isNull(jobs.doneAt), isNull(jobs.failedAt)))
			.get() !== undefined
	);
}

/** Queues Back up now's job (`backup.run`), and answers the name of the backup it writes. */
export function queueBackup(db: HubDatabase, now: Date): string {
	const name = backupName("manual", now);
	db.transaction((tx) => enqueue(tx, { kind: "backup.run", payload: { name }, dedupeKey: BACKUP_JOB_KEY }));
	return name;
}

/**
 * The daily maintenance's last step (spec §12): the day's backup unless Settings → Backups turned it off, then the
 * pruning either way.
 */
export async function dailyBackup(deps: BackupDeps, now: Date): Promise<void> {
	const settings = readBackupSettings(deps.db);
	if (settings.enabled && (await runBackup(deps, backupName("daily", now), now)) === "busy")
		deps.log({ level: "warn", message: "daily backup skipped: another backup is being written" });
	pruneBackups(deps.dataDir, settings);
}

/** Back up now's handler: the backup its payload names; while another is written, again a minute later. */
export function backupHandlers(deps: BackupDeps): JobHandlers {
	return {
		"backup.run": {
			run: async ({ name }, _job, { now }) =>
				(await runBackup(deps, name, now)) === "busy"
					? { status: "reschedule", at: new Date(now.getTime() + 60_000) }
					: { status: "done" },
		},
	};
}
