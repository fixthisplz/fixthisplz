import { rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { and, count, eq, gt, inArray, isNotNull, isNull, lt, lte, or, type SQL } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { PrivacySettings } from "../shared/settings-values.js";
import { recordAudit } from "./audit.js";
import { closedInvitationsBefore } from "./auth/invitations.js";
import { checkpoint, type HubDatabase } from "./db/database.js";
import { auditLog, invitations, reports, session, verification } from "./db/schema/index.js";
import { describeError, type Log } from "./log.js";
import { removeReportRows } from "./reports.js";
import { listScreenshotFolder, removeScreenshot, SCREENSHOTS_FOLDER } from "./screenshots.js";

/** What retention removes, by kind (spec §11.2): what Settings → Privacy previews and `retention.ran` records. */
export interface RetentionCounts {
	doneReports: number;
	screenshots: number;
	reporterEmails: number;
	closedInvitations: number;
	auditEntries: number;
}

/** One run's counts, with the fixed clean-up: expired sessions and verification rows, stray files. */
export interface RetentionRun extends RetentionCounts {
	expiredSessions: number;
	strayFiles: number;
}

/** What a run needs: the database, the data folder (screenshots) and the log of the steps that fail. */
export interface RetentionDeps {
	db: HubDatabase;
	dataDir: string;
	log: Log;
}

/** The rows one transaction of a run handles. */
const RETENTION_BATCH = 500;
/** A temporary file older than this was left by a write that never finished. */
const STRAY_FILE_AGE_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** `months` calendar months before `now`, in UTC: when a done report kept that long goes. */
export function monthsBefore(now: Date, months: number): Date {
	const at = new Date(now);
	at.setUTCMonth(at.getUTCMonth() - months);
	return at;
}

const daysBefore = (now: Date, days: number | null) =>
	days === null ? undefined : new Date(now.getTime() - days * DAY_MS);

// What each kind removes now, undefined when it keeps forever. A report kept is one not done, or done after the
// reports' cutoff: its screenshot and e-mail are counted apart from the reports that go whole.
function conditions(settings: PrivacySettings, now: Date): Record<keyof RetentionCounts, SQL | undefined> {
	const reportsBefore =
		settings.doneReportsKeptMonths === null ? undefined : monthsBefore(now, settings.doneReportsKeptMonths);
	const staying = reportsBefore && or(isNull(reports.doneAt), gt(reports.doneAt, reportsBefore));
	const screenshotsBefore = daysBefore(now, settings.screenshotsKeptDays);
	const emailsBefore = daysBefore(now, settings.reporterEmailsKeptDays);
	const invitationsBefore = daysBefore(now, settings.closedInvitationsKeptDays);
	const auditBefore = daysBefore(now, settings.auditKeptDays);
	return {
		doneReports: reportsBefore && lte(reports.doneAt, reportsBefore),
		screenshots:
			screenshotsBefore && and(eq(reports.hasScreenshot, true), lte(reports.doneAt, screenshotsBefore), staying),
		reporterEmails:
			emailsBefore && and(isNotNull(reports.reporterEmailEnc), lte(reports.doneAt, emailsBefore), staying),
		closedInvitations: invitationsBefore && closedInvitationsBefore(invitationsBefore),
		auditEntries: auditBefore && lte(auditLog.at, auditBefore),
	};
}

const TABLES = {
	doneReports: reports,
	screenshots: reports,
	reporterEmails: reports,
	closedInvitations: invitations,
	auditEntries: auditLog,
} satisfies Record<keyof RetentionCounts, SQLiteTable>;

/** What a run would remove now with these settings (Settings → Privacy, "The next run removes…"). */
export function previewRetention(db: HubDatabase, settings: PrivacySettings, now: Date): RetentionCounts {
	const where = conditions(settings, now);
	const counted = (kind: keyof RetentionCounts) =>
		where[kind] === undefined ? 0 : (db.select({ n: count() }).from(TABLES[kind]).where(where[kind]).get()?.n ?? 0);
	return {
		doneReports: counted("doneReports"),
		screenshots: counted("screenshots"),
		reporterEmails: counted("reporterEmails"),
		closedInvitations: counted("closedInvitations"),
		auditEntries: counted("auditEntries"),
	};
}

// Applies `apply` to each batch `next` gives until none is left, answering how many there were. `apply` must take
// them out of what `next` selects.
function inBatches<T>(next: () => T[], apply: (batch: T[]) => void): number {
	let total = 0;
	for (let batch = next(); batch.length > 0; batch = next()) {
		apply(batch);
		total += batch.length;
	}
	return total;
}

const reportIds = (db: HubDatabase, where: SQL | undefined) => () =>
	where === undefined
		? []
		: db
				.select({ id: reports.id })
				.from(reports)
				.where(where)
				.limit(RETENTION_BATCH)
				.all()
				.map(({ id }) => id);

// Deletes the rows of `table` matching `where` (none when undefined), a batch per statement.
function deleteInBatches(db: HubDatabase, table: SQLiteTable, id: SQLiteColumn, where: SQL | undefined): number {
	if (where === undefined) return 0;
	return inBatches(
		() =>
			db
				.select({ id })
				.from(table)
				.where(where)
				.limit(RETENTION_BATCH)
				.all()
				.map((row) => row.id as string | number),
		(batch) => db.delete(table).where(inArray(id, batch)).run(),
	);
}

// Temporary files older than an hour, and screenshot files whose report is gone (after a restore, or a removal cut short).
function removeStrayFiles(db: HubDatabase, dataDir: string, now: Date): number {
	const existing = new Set(
		db
			.select({ id: reports.id })
			.from(reports)
			.all()
			.map(({ id }) => id),
	);
	let removed = 0;
	for (const name of listScreenshotFolder(dataDir)) {
		const path = join(dataDir, SCREENSHOTS_FOLDER, name);
		const id = /^(\d+)\.(sealed|jpg)$/.exec(name)?.[1];
		const stray = name.endsWith(".tmp")
			? statSync(path).mtimeMs <= now.getTime() - STRAY_FILE_AGE_MS
			: id !== undefined && !existing.has(Number(id));
		if (!stray) continue;
		rmSync(path, { force: true });
		removed++;
	}
	return removed;
}

/**
 * Applies the retention of Settings → Privacy (spec §11.2), then the fixed clean-up: done reports with everything
 * `removeReportRows()` takes, screenshots and reporter e-mails of done reports (the report stays, with the date of
 * the removal), closed invitations, audit entries, expired sessions and verification rows, stray files. Rows go
 * `RETENTION_BATCH` at a time, each batch in a transaction, files once it is committed. A step that fails is logged
 * and the next ones still run. Recorded as `retention.ran` by System, then the WAL is checkpointed.
 */
export function runRetention({ db, dataDir, log }: RetentionDeps, settings: PrivacySettings, now: Date): RetentionRun {
	const where = conditions(settings, now);
	const step = (name: keyof RetentionRun, run: () => number): number => {
		try {
			return run();
		} catch (error) {
			log({ level: "error", message: "retention step failed", step: name, error: describeError(error) });
			return 0;
		}
	};
	const counts: RetentionRun = {
		doneReports: step("doneReports", () =>
			inBatches(reportIds(db, where.doneReports), (batch) => {
				db.transaction((tx) => removeReportRows(tx, batch));
				for (const id of batch) removeScreenshot(dataDir, id);
			}),
		),
		screenshots: step("screenshots", () =>
			inBatches(reportIds(db, where.screenshots), (batch) => {
				db.update(reports)
					.set({ hasScreenshot: false, screenshotRemovedAt: now })
					.where(inArray(reports.id, batch))
					.run();
				for (const id of batch) removeScreenshot(dataDir, id);
			}),
		),
		reporterEmails: step("reporterEmails", () =>
			inBatches(reportIds(db, where.reporterEmails), (batch) =>
				db
					.update(reports)
					.set({ reporterEmailEnc: null, reporterEmailHash: null, reporterEmailRemovedAt: now })
					.where(inArray(reports.id, batch))
					.run(),
			),
		),
		closedInvitations: step("closedInvitations", () =>
			deleteInBatches(db, invitations, invitations.id, where.closedInvitations),
		),
		auditEntries: step("auditEntries", () => deleteInBatches(db, auditLog, auditLog.id, where.auditEntries)),
		expiredSessions: step(
			"expiredSessions",
			() =>
				deleteInBatches(db, session, session.id, lt(session.expiresAt, now)) +
				deleteInBatches(db, verification, verification.id, lt(verification.expiresAt, now)),
		),
		strayFiles: step("strayFiles", () => removeStrayFiles(db, dataDir, now)),
	};
	recordAudit(db, { actor: null, action: "retention.ran", data: { ...counts } }, now);
	checkpoint(db);
	return counts;
}
