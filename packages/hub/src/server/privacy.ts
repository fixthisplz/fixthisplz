import { closeSync, fsyncSync, openSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { ReportContext } from "@fixthisplz/schema";
import { and, asc, desc, eq, inArray, isNull, lte, notInArray, type SQL, sql } from "drizzle-orm";
import type { ErasureMode, ReporterReport, ReporterSearchResult } from "../shared/privacy.js";
import { recordAudit } from "./audit.js";
import type { Sealer } from "./crypto.js";
import { checkpoint, type HubDatabase } from "./db/database.js";
import { projects, reportActivity, reports, statuses } from "./db/schema/index.js";
import type { Log } from "./log.js";
import { listReportActivity } from "./notes.js";
import { forgetReportsInQueue } from "./notify/deliveries.js";
import { emailMessages } from "./notify/email-messages.js";
import type { ReporterEmailCrypto } from "./reporter-email.js";
import { type ReportRow, removeReportRows } from "./reports.js";
import { readScreenshot, removeScreenshot } from "./screenshots.js";
import { descriptionPhraseQuery } from "./search.js";
import { readGeneralSettings } from "./settings.js";
import { zipFiles } from "./zip.js";

/** The erasure ledger, in the data folder, outside the database (spec §11.3): one JSON line per erasure. */
export const ERASURE_LEDGER = "erasures.jsonl";

/** What an anonymised report's description becomes. */
export const ERASED_DESCRIPTION = "Erased at the reporter's request";

/** How the team's notes name their authors and the people they mention in an export. */
const TEAM_MEMBER = "Team member";

/** One line of the ledger: when, how, which reports; never the address. */
interface ErasureLine {
	at: string;
	mode: ErasureMode;
	reportIds: number[];
}

/** What a reporter request works on. */
export interface PrivacyDeps {
	db: HubDatabase;
	dataDir: string;
	log: Log;
}

function describeFound(db: HubDatabase, where: SQL | undefined): ReporterReport[] {
	return db
		.select({
			id: reports.id,
			projectId: reports.projectId,
			projectName: projects.name,
			number: reports.number,
			createdAt: reports.createdAt,
			statusKey: reports.status,
			statusLabel: statuses.label,
			hasScreenshot: reports.hasScreenshot,
			anonymisedAt: reports.anonymisedAt,
		})
		.from(reports)
		.innerJoin(projects, eq(projects.id, reports.projectId))
		.innerJoin(statuses, and(eq(statuses.projectId, reports.projectId), eq(statuses.key, reports.status)))
		.where(where)
		.orderBy(desc(reports.createdAt), desc(reports.id))
		.all()
		.map(({ createdAt, statusKey, statusLabel, anonymisedAt, ...found }) => ({
			...found,
			createdAt: createdAt.toISOString(),
			status: { key: statusKey, label: statusLabel },
			anonymised: anonymisedAt !== null,
		}));
}

/**
 * The reports an address left, in every project, found by its hash (with either secret during a rotation), and the
 * other reports whose description mentions it (an FTS5 phrase query), newest first (spec §11.3).
 */
export function findReporterReports(db: HubDatabase, crypto: ReporterEmailCrypto, email: string): ReporterSearchResult {
	const found = describeFound(db, inArray(reports.reporterEmailHash, crypto.hashes(email)));
	const phrase = descriptionPhraseQuery(email);
	const mentioned =
		phrase === undefined
			? []
			: describeFound(
					db,
					and(
						inArray(reports.id, sql`(SELECT rowid FROM reports_fts WHERE reports_fts MATCH ${phrase})`),
						notInArray(
							reports.id,
							found.map(({ id }) => id),
						),
					),
				);
	return { reports: found, mentioned };
}

/**
 * The reports chosen among those the search finds now, split into the address's own and those mentioning it;
 * undefined when one of them is no longer found (the answer is `hub_privacy_changed`).
 */
export function chosenReports(
	db: HubDatabase,
	crypto: ReporterEmailCrypto,
	email: string,
	reportIds: number[],
): { own: Set<number>; mentioned: Set<number> } | undefined {
	const found = findReporterReports(db, crypto, email);
	const own = new Set(found.reports.map(({ id }) => id));
	const mentioned = new Set(found.mentioned.map(({ id }) => id));
	if (!reportIds.every((id) => own.has(id) || mentioned.has(id))) return undefined;
	return {
		own: new Set(reportIds.filter((id) => own.has(id))),
		mentioned: new Set(reportIds.filter((id) => mentioned.has(id))),
	};
}

const rowsOf = (db: HubDatabase, ids: number[]) =>
	db.select().from(reports).where(inArray(reports.id, ids)).orderBy(asc(reports.id)).all();

// A status's name as the dashboard shows it, in the hub's default language: its label, or the dashboard's own name of its key.
function statusNames(db: HubDatabase, projectId: number): (key: string | null) => string | null {
	const labels = new Map(
		db
			.select({ key: statuses.key, label: statuses.label })
			.from(statuses)
			.where(eq(statuses.projectId, projectId))
			.all()
			.map(({ key, label }) => [key, label]),
	);
	return (key) =>
		key === null
			? null
			: (labels.get(key) ?? emailMessages(readGeneralSettings(db).defaultLanguage).statuses[key] ?? key);
}

// The team's notes of a report: authors and mentions as Team member, never their names.
function exportedNotes(db: HubDatabase, reportId: number) {
	return listReportActivity(db, reportId)
		.filter(({ kind }) => kind === "note")
		.map(({ at, body, mentions }) => ({
			at,
			author: TEAM_MEMBER,
			body: mentions.reduce((text, { name }) => text.split(`@${name}`).join(`@${TEAM_MEMBER}`), body ?? ""),
		}));
}

/**
 * The ZIP a reporter asked for (spec §11.3): `reports.json` (per report its project, number, dates, description,
 * page, status and status history; for the address's own reports also the context, the e-mail and the screenshot,
 * `screenshots/<project id>-<number>.jpg`; the team's notes with `includeNotes`), never another reporter's data nor
 * the team's names or e-mails.
 */
export async function exportReporter(
	{ db, dataDir, crypto, sealer }: { db: HubDatabase; dataDir: string; crypto: ReporterEmailCrypto; sealer: Sealer },
	chosen: { own: Set<number>; mentioned: Set<number> },
	includeNotes: boolean,
	now: Date,
): Promise<Buffer> {
	const files: { name: string; data: Uint8Array }[] = [];
	const listed = [];
	for (const row of rowsOf(db, [...chosen.own, ...chosen.mentioned])) {
		const own = chosen.own.has(row.id);
		const project = db.select({ name: projects.name }).from(projects).where(eq(projects.id, row.projectId)).get();
		const name = statusNames(db, row.projectId);
		const statusHistory = db
			.select({ at: reportActivity.at, from: reportActivity.fromValue, to: reportActivity.toValue })
			.from(reportActivity)
			.where(and(eq(reportActivity.reportId, row.id), eq(reportActivity.kind, "status")))
			.orderBy(asc(reportActivity.at), asc(reportActivity.id))
			.all()
			.map(({ at, from, to }) => ({ at: at.toISOString(), from: name(from), to: name(to) }));
		const screenshotName = `screenshots/${row.projectId}-${row.number}.jpg`;
		const screenshot = own && row.hasScreenshot ? await readScreenshot(dataDir, sealer, row.id) : undefined;
		if (screenshot) files.push({ name: screenshotName, data: screenshot });
		listed.push({
			project: project?.name ?? null,
			number: row.number,
			createdAt: row.createdAt.toISOString(),
			doneAt: row.doneAt?.toISOString() ?? null,
			description: row.description,
			pageUrl: row.pageUrl,
			...(own && {
				context: row.context,
				reporterEmail: row.reporterEmailEnc === null ? null : crypto.decrypt(row.reporterEmailEnc),
			}),
			status: name(row.status),
			statusHistory,
			...(screenshot && { screenshot: screenshotName }),
			...(includeNotes && { notes: exportedNotes(db, row.id) }),
		});
	}
	const json = JSON.stringify({ exportedAt: now.toISOString(), reports: listed }, null, 2);
	return zipFiles([{ name: "reports.json", data: Buffer.from(json, "utf8") }, ...files], now);
}

// The smallest context report.schema.json accepts: the widget's version and the page's origin, nothing about the reporter.
function anonymisedContext(context: ReportContext, origin: string): ReportContext {
	return {
		schema_version: 1,
		widget_version: context.widget_version,
		url: origin,
		title: "",
		locale: "",
		timezone: "",
		user_agent: "",
		viewport: "",
		element: null,
		console: [],
		network: [],
	};
}

// Erases these reports in the caller's transaction: deleted, or anonymised (number, status, priority, assignee,
// history and notes kept). Their screenshot files are removed by the caller once committed.
function eraseRows(
	tx: Pick<HubDatabase, "run" | "delete" | "update">,
	rows: ReportRow[],
	mode: ErasureMode,
	now: Date,
): void {
	const ids = rows.map(({ id }) => id);
	if (mode === "delete") {
		removeReportRows(tx, ids);
		return;
	}
	forgetReportsInQueue(tx, ids);
	for (const row of rows) {
		const origin = new URL(row.pageUrl).origin;
		tx.update(reports)
			.set({
				description: ERASED_DESCRIPTION,
				pageUrl: origin,
				context: anonymisedContext(row.context, origin),
				reporterEmailEnc: null,
				reporterEmailHash: null,
				hasScreenshot: false,
				anonymisedAt: now,
			})
			.where(eq(reports.id, row.id))
			.run();
	}
}

/** Adds an erasure to the ledger and flushes it to the disk before the answer, so a restore cannot undo it. */
export function appendErasure(dataDir: string, line: ErasureLine): void {
	const file = openSync(join(dataDir, ERASURE_LEDGER), "a");
	try {
		writeSync(file, `${JSON.stringify(line)}\n`);
		fsyncSync(file);
	} finally {
		closeSync(file);
	}
}

/**
 * Erases the chosen reports (spec §11.3) in one transaction with its `privacy.erased` entry by `actorId` (the mode,
 * the count, the ids), then removes their screenshots, writes the ledger line and checkpoints the WAL. Answers how
 * many were erased.
 */
export function eraseReporter(
	{ db, dataDir }: PrivacyDeps,
	actorId: string,
	reportIds: number[],
	mode: ErasureMode,
	now: Date,
): number {
	const rows = rowsOf(db, reportIds);
	db.transaction((tx) => {
		eraseRows(tx, rows, mode, now);
		recordAudit(tx, { actor: actorId, action: "privacy.erased", data: { mode, count: rows.length, reportIds } }, now);
	});
	for (const { id } of rows) removeScreenshot(dataDir, id);
	appendErasure(dataDir, { at: now.toISOString(), mode, reportIds });
	checkpoint(db);
	return rows.length;
}

function readLedger(dataDir: string): ErasureLine[] {
	let text: string;
	try {
		text = readFileSync(join(dataDir, ERASURE_LEDGER), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	return text
		.split("\n")
		.filter((line) => line.trim() !== "")
		.map((line) => JSON.parse(line) as ErasureLine);
}

/**
 * Applies the ledger again at start-up (spec §11.3): each line erases its reports created at or before its time
 * that are still there (deleted) or not anonymised yet, so a restored older database does not bring erased data
 * back; a report created later with a reused id is left alone. Idempotent; answers how many it erased.
 */
export function applyErasureLedger({ db, dataDir, log }: PrivacyDeps): number {
	let erased = 0;
	for (const line of readLedger(dataDir)) {
		const at = new Date(line.at);
		const rows = db
			.select()
			.from(reports)
			.where(
				and(
					inArray(reports.id, line.reportIds),
					lte(reports.createdAt, at),
					line.mode === "anonymise" ? isNull(reports.anonymisedAt) : undefined,
				),
			)
			.all();
		if (rows.length === 0) continue;
		db.transaction((tx) => eraseRows(tx, rows, line.mode, at));
		for (const { id } of rows) removeScreenshot(dataDir, id);
		erased += rows.length;
	}
	if (erased > 0) {
		log({ level: "warn", message: "erasure ledger applied again", reports: erased });
		checkpoint(db);
	}
	return erased;
}
