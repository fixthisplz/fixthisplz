import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { eq, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BACKUP_NAME, backupName, listBackups, pruneBackups, runBackup } from "../src/server/backups.js";
import { BACKUPS_FOLDER, DATABASE_FILE } from "../src/server/db/database.js";
import { auditLog, jobs, reports } from "../src/server/db/schema/index.js";
import { ensureRecurring } from "../src/server/jobs/recurring.js";
import { applyErasureLedger } from "../src/server/privacy.js";
import { createProject } from "../src/server/projects.js";
import { hasScreenshotFile } from "../src/server/screenshots.js";
import { startSecurity } from "../src/server/security.js";
import { DEFAULT_BACKUP_SETTINGS } from "../src/shared/settings-values.js";
import { call, memberSignedIn, runJobs, signedIn, signInAgain, testApp, testDatabase } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

// The free space `statfsSync()` reports, when a test sets it; the real one otherwise.
const disk = vi.hoisted(() => ({ freeBytes: undefined as number | undefined }));
vi.mock("node:fs", async (original) => {
	const fs = await original<typeof import("node:fs")>();
	const statfsSync = ((path: string) => {
		const real = fs.statfsSync(path);
		return disk.freeBytes === undefined ? real : { ...real, bsize: 1, bavail: disk.freeBytes };
	}) as typeof fs.statfsSync;
	return { ...fs, statfsSync };
});
afterEach(() => {
	disk.freeBytes = undefined;
});

const NOW = new Date("2026-11-26T03:00:00.000Z");
const folderOf = (dataDir: string) => join(dataDir, BACKUPS_FOLDER);
const filesOf = (dataDir: string) => (existsSync(folderOf(dataDir)) ? readdirSync(folderOf(dataDir)).sort() : []);
const deps = ({ db, dataDir }: { db: ReturnType<typeof testDatabase>["db"]; dataDir: string }) => ({
	db,
	dataDir,
	log: () => {},
});
const entries = (db: ReturnType<typeof testDatabase>["db"], ...actions: string[]) =>
	db
		.select()
		.from(auditLog)
		.where(inArray(auditLog.action, actions as never[]))
		.all();

function touch(dataDir: string, ...names: string[]): void {
	for (const name of names) writeFileSync(join(folderOf(dataDir), name), "");
}

describe("backupName", () => {
	it("names a daily backup by its day and a manual one by its time, both as BACKUP_NAME accepts", () => {
		expect(backupName("daily", NOW)).toBe("fixthisplz-2026-11-26.db");
		expect(backupName("manual", new Date("2026-11-26T14:05:09.123Z"))).toBe("fixthisplz-2026-11-26-140509-manual.db");
		for (const name of [
			"fixthisplz-2026-11-26.db",
			"fixthisplz-2026-11-26-140509-manual.db",
			"before-migration-2026-11-26T14-05-09-123Z.db",
		])
			expect(name).toMatch(BACKUP_NAME);
		for (const name of ["fixthisplz.db", "../fixthisplz.db", "fixthisplz-2026-11-26.db.tmp", "notes.txt"])
			expect(name).not.toMatch(BACKUP_NAME);
	});
});

describe("runBackup", () => {
	it("writes a copy that passes quick_check, readable by the hub's user only, and audits it", async () => {
		const hub = testDatabase();
		createProject(hub.db, { name: "Shop", color: "orange" });

		expect(await runBackup(deps(hub), "fixthisplz-2026-11-26.db", NOW)).toBe("created");

		const file = join(folderOf(hub.dataDir), "fixthisplz-2026-11-26.db");
		expect(filesOf(hub.dataDir)).toEqual(["fixthisplz-2026-11-26.db"]);
		expect(statSync(file).mode & 0o777).toBe(0o600);
		const copy = new Database(file, { readonly: true });
		expect(copy.pragma("quick_check", { simple: true })).toBe("ok");
		expect(copy.prepare("SELECT name FROM projects").pluck().all()).toEqual(["Shop"]);
		copy.close();
		const [entry] = entries(hub.db, "backup.created");
		expect(entry).toMatchObject({
			actorId: null,
			targetKind: "backup",
			targetId: "fixthisplz-2026-11-26.db",
			data: { name: "fixthisplz-2026-11-26.db", kind: "daily", sizeBytes: statSync(file).size },
		});
	});

	it("is skipped and audited when the free space is under twice the database's size", async () => {
		const hub = testDatabase();
		disk.freeBytes = 4096;

		expect(await runBackup(deps(hub), "fixthisplz-2026-11-26.db", NOW)).toBe("failed");

		expect(filesOf(hub.dataDir)).toEqual([]);
		const [entry] = entries(hub.db, "backup.failed");
		expect(entry?.data).toEqual({ name: "fixthisplz-2026-11-26.db", kind: "daily", reason: "Not enough disk space" });
		expect(JSON.stringify(entry)).not.toContain(hub.dataDir);
	});

	it("removes the temporary file a backup cut short left behind", async () => {
		const hub = testDatabase();
		mkdirSync(folderOf(hub.dataDir), { recursive: true });
		touch(hub.dataDir, "fixthisplz-2026-11-25.db.tmp", "notes.txt");

		expect(await runBackup(deps(hub), "fixthisplz-2026-11-26.db", NOW)).toBe("created");

		expect(filesOf(hub.dataDir)).toEqual(["fixthisplz-2026-11-26.db", "notes.txt"]);
	});

	it("runs one backup at a time", async () => {
		const hub = testDatabase();

		const [first, second] = await Promise.all([
			runBackup(deps(hub), "fixthisplz-2026-11-26.db", NOW),
			runBackup(deps(hub), "fixthisplz-2026-11-26-030000-manual.db", NOW),
		]);

		expect([first, second]).toEqual(["created", "busy"]);
	});
});

describe("pruneBackups", () => {
	it("keeps the newest of each kind by its count, every manual backup and any other file", () => {
		const hub = testDatabase();
		backupsFolder(hub.dataDir);
		const daily = Array.from({ length: 9 }, (_, day) => `fixthisplz-2026-11-${String(day + 10)}.db`);
		const before = Array.from({ length: 5 }, (_, hour) => `before-migration-2026-11-20T1${hour}-00-00-000Z.db`);
		const manual = ["fixthisplz-2026-11-01-100000-manual.db", "fixthisplz-2026-11-02-100000-manual.db"];
		touch(hub.dataDir, ...daily, ...before, ...manual, "notes.txt");

		expect(pruneBackups(hub.dataDir, DEFAULT_BACKUP_SETTINGS)).toBe(4);

		expect(filesOf(hub.dataDir)).toEqual([...before.slice(2), ...daily.slice(2), ...manual, "notes.txt"].sort());
	});

	it("keeps them all when a count keeps them all", () => {
		const hub = testDatabase();
		backupsFolder(hub.dataDir);
		touch(hub.dataDir, "fixthisplz-2026-11-10.db", "fixthisplz-2026-11-11.db");

		expect(pruneBackups(hub.dataDir, { ...DEFAULT_BACKUP_SETTINGS, dailyKept: null })).toBe(0);
		expect(pruneBackups(hub.dataDir, { ...DEFAULT_BACKUP_SETTINGS, dailyKept: 1 })).toBe(1);
		expect(filesOf(hub.dataDir)).toEqual(["fixthisplz-2026-11-11.db"]);
	});
});

// The folder the backups go to, as the first backup creates it.
function backupsFolder(dataDir: string): void {
	mkdirSync(folderOf(dataDir), { recursive: true });
}

describe("the daily maintenance", () => {
	async function maintained(patch: object = {}) {
		const hub = testApp();
		const session = await signedIn(hub.app);
		if (Object.keys(patch).length > 0)
			expect((await call(hub.app, "PATCH", "/api/v1/settings/backups", { session, body: patch })).status).toBe(200);
		backupsFolder(hub.config.dataDir);
		touch(hub.config.dataDir, ...Array.from({ length: 8 }, (_, day) => `fixthisplz-2020-01-1${day}.db`));
		ensureRecurring(hub.db, hub.clock.now());
		await runJobs(hub, { advanceMs: 86_400_000 });
		return hub;
	}

	it("writes the day's backup last, then keeps the newest by the count", async () => {
		const hub = await maintained();

		const daily = filesOf(hub.config.dataDir).filter((name) => !name.startsWith("fixthisplz-2020"));
		expect(daily).toHaveLength(1);
		expect(daily[0]).toMatch(/^fixthisplz-\d{4}-\d{2}-\d{2}\.db$/);
		expect(filesOf(hub.config.dataDir)).toHaveLength(7);
		expect(entries(hub.db, "backup.created")).toHaveLength(1);
	});

	it("writes no backup while the daily backup is off, and still prunes", async () => {
		const hub = await maintained({ enabled: false });

		expect(filesOf(hub.config.dataDir)).toEqual(
			Array.from({ length: 7 }, (_, day) => `fixthisplz-2020-01-1${day + 1}.db`),
		);
		expect(entries(hub.db, "backup.created", "backup.failed")).toEqual([]);
	});

	it("records a backup that failed, prunes and runs again the next day", async () => {
		disk.freeBytes = 1;
		const hub = await maintained();

		expect(entries(hub.db, "backup.failed")).toHaveLength(1);
		expect(filesOf(hub.config.dataDir)).toHaveLength(7);
		const maintenance = hub.db.select().from(jobs).where(eq(jobs.kind, "jobs.prune")).get();
		expect(maintenance).toMatchObject({ doneAt: null, failedAt: null });
	});
});

describe("backup routes", () => {
	it("are for admins only", async () => {
		const hub = testApp();
		await signedIn(hub.app);
		const member = await memberSignedIn(hub, null);

		expect((await call(hub.app, "GET", "/api/v1/backups")).status).toBe(401);
		for (const [method, path] of [
			["GET", "/api/v1/backups"],
			["POST", "/api/v1/backups"],
			["GET", "/api/v1/backups/fixthisplz-2026-11-26.db"],
			["DELETE", "/api/v1/backups/fixthisplz-2026-11-26.db"],
		] as const)
			expect((await call(hub.app, method, path, { session: member })).status).toBe(403);
	});

	it("back up now: queued once, then listed with its kind, time and size", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);

		const first = await call(hub.app, "POST", "/api/v1/backups", { session });
		expect(first.status).toBe(202);
		const { name } = (await first.json()) as { name: string };
		expect(name).toMatch(/^fixthisplz-\d{4}-\d{2}-\d{2}-\d{6}-manual\.db$/);
		const again = await call(hub.app, "POST", "/api/v1/backups", { session });
		expect(again.status).toBe(409);
		expect(await again.json()).toMatchObject({ code: "hub_backup_running" });

		await runJobs(hub);

		const listed = await call(hub.app, "GET", "/api/v1/backups", { session });
		expect(listed.status).toBe(200);
		const body = await listed.json();
		expect(body).toMatchObject({
			backups: [{ name, kind: "manual", sizeBytes: statSync(join(folderOf(hub.config.dataDir), name)).size }],
			last: { result: "created", name, error: null },
			lowDisk: false,
		});
		expect(body.freeBytes).toBeGreaterThan(0);
		expect(new Date(body.nextAt).getUTCHours()).toBe(3);
		expect((await call(hub.app, "POST", "/api/v1/backups", { session })).status).toBe(202);
	});

	it("says when the free space is low, and that no daily backup is planned while it is off", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);
		await call(hub.app, "PATCH", "/api/v1/settings/backups", { session, body: { enabled: false } });
		disk.freeBytes = 50 * 1024 * 1024;

		const body = await (await call(hub.app, "GET", "/api/v1/backups", { session })).json();

		expect(body).toMatchObject({ backups: [], last: null, nextAt: null, freeBytes: 50 * 1024 * 1024, lowDisk: true });
	});

	it("downloads a backup as an attachment, audited", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);
		await runBackup({ db: hub.db, dataDir: hub.config.dataDir, log: () => {} }, "fixthisplz-2026-11-26.db", NOW);
		const file = join(folderOf(hub.config.dataDir), "fixthisplz-2026-11-26.db");

		const response = await call(hub.app, "GET", "/api/v1/backups/fixthisplz-2026-11-26.db", { session });

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/octet-stream");
		expect(response.headers.get("content-disposition")).toBe('attachment; filename="fixthisplz-2026-11-26.db"');
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(Buffer.from(await response.arrayBuffer()).equals(readFileSync(file))).toBe(true);
		expect(entries(hub.db, "backup.downloaded")).toMatchObject([
			{ targetId: "fixthisplz-2026-11-26.db", data: { name: "fixthisplz-2026-11-26.db" } },
		]);
	});

	it("answers 404 for a name that is not a backup the listing gives", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);
		writeFileSync(join(hub.config.dataDir, "notes.txt"), "secret");

		for (const name of [
			"fixthisplz-2026-11-25.db",
			"..%2Ffixthisplz.db",
			`%2e%2e%2f${DATABASE_FILE}`,
			DATABASE_FILE,
			"%2Fetc%2Fpasswd",
			"..%2Fnotes.txt",
		]) {
			for (const method of ["GET", "DELETE"]) {
				const response = await call(hub.app, method, `/api/v1/backups/${name}`, { session });
				expect(response.status, `${method} ${name}`).toBe(404);
			}
		}
		expect(existsSync(join(hub.config.dataDir, DATABASE_FILE))).toBe(true);
		expect(entries(hub.db, "backup.downloaded", "backup.deleted")).toEqual([]);
	});

	it("deletes a backup, audited", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);
		await runBackup({ db: hub.db, dataDir: hub.config.dataDir, log: () => {} }, "fixthisplz-2026-11-26.db", NOW);

		const response = await call(hub.app, "DELETE", "/api/v1/backups/fixthisplz-2026-11-26.db", { session });

		expect(response.status).toBe(204);
		expect(listBackups(hub.config.dataDir)).toEqual([]);
		expect(entries(hub.db, "backup.deleted")).toMatchObject([{ targetId: "fixthisplz-2026-11-26.db" }]);
		expect((await call(hub.app, "DELETE", "/api/v1/backups/fixthisplz-2026-11-26.db", { session })).status).toBe(404);
	});
});

describe("restoring a backup", () => {
	it("brings the database back as it was, erasures applied again, and a gone screenshot said so", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);
		const project = createProject(hub.db, { name: "Shop", color: "orange" });
		const erased = await addReport(hub, project.id, { reporterEmail: "claire@example.fr" });
		const deletedLater = await addReport(hub, project.id, { screenshot: true });
		await call(hub.app, "POST", "/api/v1/backups", { session });
		await runJobs(hub);
		const [backup] = listBackups(hub.config.dataDir);
		const after = await addReport(hub, project.id, { screenshot: true });
		await call(hub.app, "POST", "/api/v1/privacy/reporter/erase", {
			session,
			body: { email: "claire@example.fr", reportIds: [erased], mode: "delete" },
		});
		await call(hub.app, "DELETE", `/api/v1/reports/${deletedLater}`, { session });

		// Stop the hub, copy the backup over the database and remove the WAL's files, start with the same secret.
		hub.db.$client.close();
		const { dataDir } = hub.config;
		copyFileSync(join(folderOf(dataDir), backup?.name ?? ""), join(dataDir, DATABASE_FILE));
		for (const suffix of ["-wal", "-shm"]) rmSync(join(dataDir, DATABASE_FILE + suffix), { force: true });
		const restarted = testApp({ dataDir, env: { FIXTHISPLZ_SECRET: hub.config.secret.toString("base64") } });
		startSecurity({ ...restarted, log: () => {} });
		applyErasureLedger({ ...restarted, dataDir, log: () => {} });

		const ids = restarted.db
			.select({ id: reports.id })
			.from(reports)
			.all()
			.map(({ id }) => id);
		expect(ids).toEqual([deletedLater]);
		const again = await signInAgain(restarted.app);
		const report = await (
			await call(restarted.app, "GET", `/api/v1/reports/${deletedLater}`, { session: again })
		).json();
		expect(report).toMatchObject({ hasScreenshot: true, screenshotMissing: true });
		expect(hasScreenshotFile(dataDir, after)).toBe(true);
		ensureRecurring(restarted.db, restarted.clock.now());
		await runJobs(restarted, { advanceMs: 86_400_000 });
		expect(hasScreenshotFile(dataDir, after)).toBe(false);
	});
});
