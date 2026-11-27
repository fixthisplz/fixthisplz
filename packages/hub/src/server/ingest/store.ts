import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { errorCodes } from "@fixthisplz/schema";
import { asc, desc, eq, sql } from "drizzle-orm";
import type { Sealer } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { priorities, reportActivity, reports } from "../db/schema/index.js";
import { describeError, type Log } from "../log.js";
import { queueReportCreated } from "../notify/events.js";
import type { ReporterEmailCrypto } from "../reporter-email.js";
import { topOfColumn } from "../reports.js";
import { SCREENSHOTS_FOLDER, sealedScreenshotPath, temporaryScreenshotPath } from "../screenshots.js";
import type { Refusal } from "./messages.js";
import type { Submission } from "./submission.js";

/** What storing a report needs. */
export interface StoreDeps {
	db: HubDatabase;
	dataDir: string;
	reporterEmail: ReporterEmailCrypto;
	/** Seals the screenshot before it reaches the disk (spec §11.1). */
	screenshotSealer: Sealer;
	log: Log;
}

const STORE_FAILED: Refusal = { error: errorCodes.storeFailed, message: "storeFailed" };
const SAVE_FAILED: Refusal = { error: errorCodes.saveFailed, message: "saveFailed" };

/** A stored report: its id and the number the reporter sees (`#12`), counted per project. */
export type StoredReport = { id: number; number: string };

/**
 * Stores a checked submission as a `new` report of the project (spec §5.1), with the project's default priority, at
 * the top of its board column. The screenshot is sealed and written under a
 * temporary name first, then takes the report's id once the row is committed, so no row ever names a missing file
 * and a failed insert leaves no file. The number, the row, its `created` activity and its `report.created` event are
 * written in one transaction.
 * A screenshot that cannot be written or renamed answers `fixthisplz_store_failed`, a row that cannot be inserted
 * `fixthisplz_save_failed`, as in the plugin; both are logged without the report's content.
 */
export async function storeReport(
	deps: StoreDeps,
	projectId: number,
	submission: Submission,
): Promise<StoredReport | { refusal: Refusal }> {
	const { db, dataDir, log } = deps;
	const failed = (error: unknown, refusal: Refusal) => {
		log({
			level: "error",
			message: "report not stored",
			projectId,
			code: refusal.error.code,
			error: describeError(error),
		});
		return { refusal };
	};

	let temporary: string | undefined;
	if (submission.screenshot) {
		temporary = temporaryScreenshotPath(dataDir);
		try {
			await mkdir(join(dataDir, SCREENSHOTS_FOLDER), { recursive: true });
		} catch (error) {
			return failed(error, STORE_FAILED);
		}
		try {
			await writeFile(temporary, deps.screenshotSealer.sealBytes(submission.screenshot), { flag: "wx" });
		} catch (error) {
			await rm(temporary, { force: true });
			return failed(error, STORE_FAILED);
		}
	}

	let stored: { id: number; number: number };
	try {
		stored = insertReport(deps, projectId, submission);
	} catch (error) {
		if (temporary) await rm(temporary, { force: true });
		return failed(error, SAVE_FAILED);
	}

	if (temporary) {
		try {
			await rename(temporary, sealedScreenshotPath(dataDir, stored.id));
		} catch (error) {
			await rm(temporary, { force: true });
			db.delete(reports).where(eq(reports.id, stored.id)).run();
			return failed(error, STORE_FAILED);
		}
	}
	return { id: stored.id, number: `#${stored.number}` };
}

// Synchronous, so no other submission runs between reading the last number and inserting the next one.
function insertReport({ db, reporterEmail }: StoreDeps, projectId: number, submission: Submission) {
	const { description, context, reporterEmail: email, screenshot } = submission;
	return db.transaction((tx) => {
		const last = tx
			.select({ number: sql<number>`coalesce(max(${reports.number}), 0)` })
			.from(reports)
			.where(eq(reports.projectId, projectId))
			.get();
		// The project's default priority; without one, its lowest.
		const priority = tx
			.select({ key: priorities.key })
			.from(priorities)
			.where(eq(priorities.projectId, projectId))
			.orderBy(desc(priorities.isDefault), asc(priorities.position))
			.limit(1)
			.get();
		const row = tx
			.insert(reports)
			.values({
				projectId,
				number: (last?.number ?? 0) + 1,
				description,
				pageUrl: context.url,
				context,
				hasScreenshot: screenshot !== undefined,
				reporterEmailEnc: email === undefined ? null : reporterEmail.encrypt(email),
				reporterEmailHash: email === undefined ? null : reporterEmail.hash(email),
				priority: priority?.key ?? "",
				boardPosition: topOfColumn(db, projectId, "new"),
			})
			.returning()
			.get();
		tx.insert(reportActivity).values({ reportId: row.id, kind: "created" }).run();
		queueReportCreated(db, row);
		return { id: row.id, number: row.number };
	});
}
