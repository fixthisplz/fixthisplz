import { rmSync } from "node:fs";
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, type SQL, sql } from "drizzle-orm";
import { INBOX_STATUSES, type ReportSort } from "../shared/inbox.js";
import type { Priority, ReportActivityEntry, ReportDetail, ReportSummary, Status } from "../shared/reports.js";
import { type Actor, can, loadActor, visibleProjects } from "./access.js";
import { toCsv } from "./csv.js";
import type { HubDatabase } from "./db/database.js";
import { priorities, projects, reportActivity, reports, statuses, user } from "./db/schema/index.js";
import type { ReporterEmailCrypto } from "./reporter-email.js";
import { screenshotPath } from "./screenshots.js";
import { searchQuery } from "./search.js";

/** A `reports` row. */
export type ReportRow = typeof reports.$inferSelect;

/** The most reports a list answers at once (spec §9). */
export const REPORTS_PAGE_SIZE = 50;

/** The length of a summary's excerpt, `…` included, in characters. */
export const EXCERPT_LENGTH = 160;

/**
 * Where a page of the list ends, as the sort's keys of its last report: `[createdAt ms, id]`, or
 * `[priority position, createdAt ms, id]` by priority. The id tells apart reports created in the same millisecond.
 */
export type ReportCursor = number[];

/** What `listReports()` keeps and how it orders them; every filter is optional, and they all apply together. */
export interface ReportFilters {
	sort: ReportSort;
	/** At most `REPORTS_PAGE_SIZE`. */
	limit: number;
	projectId?: number;
	statuses?: string[];
	priorities?: string[];
	/** Only `new` and `seen` reports (spec §9). */
	inbox?: boolean;
	/** Created at or after. */
	createdFrom?: Date;
	/** Created before. */
	createdBefore?: Date;
	/** What someone typed in the search field (`searchQuery()`); no word, no search. */
	search?: string;
	/** Only the reports of this assignee (a user id), or the unassigned ones (null). */
	assigneeId?: string | null;
	/** The page after this cursor (`decodeReportCursor()`). */
	after?: ReportCursor;
}

/** The filters and sort of `exportReports()`: those of the list, without its pages. */
export type ExportFilters = Omit<ReportFilters, "limit" | "after">;

const iso = (date: Date | null) => date?.toISOString() ?? null;

export function findReport(db: HubDatabase, id: number): ReportRow | undefined {
	return db.select().from(reports).where(eq(reports.id, id)).get();
}

/** The reports among these ids that exist, in no particular order. */
export function findReports(db: HubDatabase, ids: number[]): ReportRow[] {
	return db.select().from(reports).where(inArray(reports.id, ids)).all();
}

/** The hub's statuses in board order. */
export function listStatuses(db: HubDatabase): Status[] {
	return db.select().from(statuses).orderBy(asc(statuses.position), asc(statuses.key)).all();
}

/** The hub's priorities, lowest first. */
export function listPriorities(db: HubDatabase): Priority[] {
	return db.select().from(priorities).orderBy(asc(priorities.position), asc(priorities.key)).all();
}

const cursorLength = (sort: ReportSort) => (sort === "priority" ? 3 : 2);

function encodeCursor(values: ReportCursor): string {
	return Buffer.from(JSON.stringify(values)).toString("base64url");
}

/** The cursor a list answered, for the same sort; undefined when it is not one. */
export function decodeReportCursor(sort: ReportSort, cursor: string): ReportCursor | undefined {
	let values: unknown;
	try {
		values = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
	} catch {
		return undefined;
	}
	if (!Array.isArray(values) || values.length !== cursorLength(sort)) return undefined;
	return values.every((value) => Number.isSafeInteger(value)) ? values : undefined;
}

function excerptOf(start: string): string {
	const characters = Array.from(start);
	return characters.length > EXCERPT_LENGTH ? `${characters.slice(0, EXCERPT_LENGTH - 1).join("")}…` : start;
}

// The reports the filters keep among those of the projects where the actor reads reports.
function filterConditions(actor: Actor, filters: ExportFilters): (SQL | undefined)[] {
	const search = filters.search === undefined ? undefined : searchQuery(filters.search);
	return [
		visibleProjects(actor, reports.projectId, "reports", "read"),
		filters.projectId === undefined ? undefined : eq(reports.projectId, filters.projectId),
		filters.statuses ? inArray(reports.status, filters.statuses) : undefined,
		filters.priorities ? inArray(reports.priority, filters.priorities) : undefined,
		filters.inbox ? inArray(reports.status, [...INBOX_STATUSES]) : undefined,
		filters.createdFrom ? gte(reports.createdAt, filters.createdFrom) : undefined,
		filters.createdBefore ? lt(reports.createdAt, filters.createdBefore) : undefined,
		filters.assigneeId === undefined
			? undefined
			: filters.assigneeId === null
				? isNull(reports.assigneeId)
				: eq(reports.assigneeId, filters.assigneeId),
		search === undefined
			? undefined
			: sql`${reports.id} IN (SELECT rowid FROM reports_fts WHERE reports_fts MATCH ${search})`,
	];
}

const sortKeys = (sort: ReportSort) =>
	sort === "priority" ? [priorities.position, reports.createdAt, reports.id] : [reports.createdAt, reports.id];

const orderOf = (sort: ReportSort) => sortKeys(sort).map((key) => (sort === "oldest" ? asc(key) : desc(key)));

/**
 * A page of the reports of the projects where the actor reads reports (`visibleProjects()`), filtered and sorted, with
 * the cursor of the next page, or null on the last one.
 */
export function listReports(
	db: HubDatabase,
	actor: Actor,
	filters: ReportFilters,
): { reports: ReportSummary[]; nextCursor: string | null } {
	const { sort, after } = filters;
	const keys = sortKeys(sort);
	const conditions = filterConditions(actor, filters);
	if (after) {
		// A row value comparison: the rows strictly after the cursor in the sort's order.
		const columns = sql.join(keys, sql`, `);
		const values = sql.join(
			after.map((value) => sql`${value}`),
			sql`, `,
		);
		conditions.push(sort === "oldest" ? sql`(${columns}) > (${values})` : sql`(${columns}) < (${values})`);
	}
	const rows = db
		.select({
			id: reports.id,
			projectId: reports.projectId,
			number: reports.number,
			start: sql<string>`substr(${reports.description}, 1, ${EXCERPT_LENGTH + 1})`,
			pageUrl: reports.pageUrl,
			status: reports.status,
			priority: reports.priority,
			priorityPosition: priorities.position,
			createdAt: reports.createdAt,
			hasScreenshot: reports.hasScreenshot,
			assigneeId: user.id,
			assigneeName: user.name,
		})
		.from(reports)
		.innerJoin(priorities, eq(priorities.key, reports.priority))
		.leftJoin(user, eq(user.id, reports.assigneeId))
		.where(and(...conditions))
		.orderBy(...orderOf(sort))
		.limit(filters.limit + 1)
		.all();

	const page = rows.slice(0, filters.limit);
	const last = page.at(-1);
	const nextCursor =
		rows.length > filters.limit && last
			? encodeCursor(
					sort === "priority"
						? [last.priorityPosition, last.createdAt.getTime(), last.id]
						: [last.createdAt.getTime(), last.id],
				)
			: null;
	return {
		reports: page.map(({ start, priorityPosition, createdAt, assigneeId, assigneeName, ...row }) => ({
			...row,
			excerpt: excerptOf(start),
			createdAt: createdAt.toISOString(),
			assignee: assigneeId === null || assigneeName === null ? null : { id: assigneeId, name: assigneeName },
		})),
		nextCursor,
	};
}

/** The columns of `exportReports()`, in order. The reporter's e-mail is never exported (spec §11). */
const EXPORT_COLUMNS = [
	"project",
	"number",
	"created_at",
	"status",
	"priority",
	"assignee",
	"description",
	"page_url",
] as const;

/**
 * Every report `listReports()` would show with these filters, without pages, as a CSV file (`toCsv()`): one line per
 * report under the `EXPORT_COLUMNS` header, with the project's and the assignee's names and the status and priority
 * keys.
 */
export function exportReports(db: HubDatabase, actor: Actor, filters: ExportFilters): string {
	const rows = db
		.select({
			project: projects.name,
			number: reports.number,
			createdAt: reports.createdAt,
			status: reports.status,
			priority: reports.priority,
			assignee: user.name,
			description: reports.description,
			pageUrl: reports.pageUrl,
		})
		.from(reports)
		.innerJoin(projects, eq(projects.id, reports.projectId))
		.innerJoin(priorities, eq(priorities.key, reports.priority))
		.leftJoin(user, eq(user.id, reports.assigneeId))
		.where(and(...filterConditions(actor, filters)))
		.orderBy(...orderOf(filters.sort))
		.all();
	return toCsv([
		[...EXPORT_COLUMNS],
		...rows.map((row) => [
			row.project,
			String(row.number),
			row.createdAt.toISOString(),
			row.status,
			row.priority,
			row.assignee ?? "",
			row.description,
			row.pageUrl,
		]),
	]);
}

/** How many `new` reports the actor can read: the rail's unread count (spec §9). */
export function countUnread(db: HubDatabase, actor: Actor): number {
	const row = db
		.select({ count: count() })
		.from(reports)
		.where(and(eq(reports.status, "new"), visibleProjects(actor, reports.projectId, "reports", "read")))
		.get();
	return row?.count ?? 0;
}

/**
 * A report in full; the e-mail is decrypted, so answer it only to someone who reads the project's reports. An e-mail
 * that no longer decrypts (`FIXTHISPLZ_SECRET` changed) is answered as unreadable, so the report still opens.
 */
export function describeReport(row: ReportRow, reporterEmail: ReporterEmailCrypto): ReportDetail {
	const email = row.reporterEmailEnc === null ? null : decryptOrNull(reporterEmail, row.reporterEmailEnc);
	return {
		id: row.id,
		projectId: row.projectId,
		number: row.number,
		createdAt: row.createdAt.toISOString(),
		description: row.description,
		pageUrl: row.pageUrl,
		context: { ...row.context },
		hasScreenshot: row.hasScreenshot,
		reporterEmail: email,
		reporterEmailUnreadable: row.reporterEmailEnc !== null && email === null,
		status: row.status,
		priority: row.priority,
		assigneeId: row.assigneeId,
		seenAt: iso(row.seenAt),
		statusChangedAt: iso(row.statusChangedAt),
		doneAt: iso(row.doneAt),
	};
}

function decryptOrNull(reporterEmail: ReporterEmailCrypto, stored: string): string | null {
	try {
		return reporterEmail.decrypt(stored);
	} catch {
		return null;
	}
}

function selectActivity(db: HubDatabase, condition: SQL): ReportActivityEntry[] {
	return db
		.select({
			id: reportActivity.id,
			at: reportActivity.at,
			kind: reportActivity.kind,
			userId: user.id,
			userName: user.name,
			fromValue: reportActivity.fromValue,
			toValue: reportActivity.toValue,
			body: reportActivity.body,
		})
		.from(reportActivity)
		.leftJoin(user, eq(user.id, reportActivity.userId))
		.where(condition)
		.orderBy(asc(reportActivity.at), asc(reportActivity.id))
		.all()
		.map(({ at, userId, userName, ...entry }) => ({
			...entry,
			at: at.toISOString(),
			user: userId === null || userName === null ? null : { id: userId, name: userName },
		}));
}

/** A report's history, oldest first, with each author's name; a deleted author shows as none. */
export function listReportActivity(db: HubDatabase, reportId: number): ReportActivityEntry[] {
	return selectActivity(db, eq(reportActivity.reportId, reportId));
}

/** Adds an internal note (already trimmed and checked against `MAX_NOTE_LENGTH`) to a report's history. */
export function addReportNote(db: HubDatabase, reportId: number, userId: string, body: string): ReportActivityEntry {
	const { id } = db
		.insert(reportActivity)
		.values({ reportId, userId, kind: "note", body })
		.returning({ id: reportActivity.id })
		.get();
	const [entry] = selectActivity(db, eq(reportActivity.id, id));
	if (!entry) throw new Error("The note just added is missing");
	return entry;
}

/** What `changeReport()` may change; `assigneeId` null unassigns. */
export interface ReportChanges {
	status?: string;
	priority?: string;
	assigneeId?: string | null;
}

/** Why a change is refused: the status or priority does not exist, or the assignee does not write the reports. */
export type ChangeRefusal = { unknown: "status" | "priority" | "assignee" };

type Resolved = { status?: Status; priority?: string; assigneeId?: string | null };

// Whether the user may be given the project's reports: they write them, as `can()` decides (spec §6.3).
function canBeAssigned(db: HubDatabase, userId: string, projectId: number): boolean {
	const assignee = loadActor(db, userId);
	return assignee !== undefined && can(assignee, projectId, "reports", "write");
}

// The fields of `changes` that really change this report, checked; reads only.
function resolveChanges(db: HubDatabase, row: ReportRow, changes: ReportChanges): Resolved | ChangeRefusal {
	const statusKey = changes.status === row.status ? undefined : changes.status;
	const status =
		statusKey === undefined ? undefined : db.select().from(statuses).where(eq(statuses.key, statusKey)).get();
	if (statusKey !== undefined && !status) return { unknown: "status" };
	const priority = changes.priority === row.priority ? undefined : changes.priority;
	if (priority !== undefined && !db.select().from(priorities).where(eq(priorities.key, priority)).get()) {
		return { unknown: "priority" };
	}
	const assigneeId = changes.assigneeId === row.assigneeId ? undefined : changes.assigneeId;
	if (assigneeId && !canBeAssigned(db, assigneeId, row.projectId)) return { unknown: "assignee" };
	return { status, priority, assigneeId };
}

function writeChanges(db: HubDatabase, row: ReportRow, userId: string | null, resolved: Resolved): ReportRow {
	const { status, priority, assigneeId } = resolved;
	if (!status && priority === undefined && assigneeId === undefined) return row;
	const now = new Date();
	const entry = { reportId: row.id, at: now, userId };
	const set = {
		...(status && {
			status: status.key,
			statusChangedAt: now,
			seenAt: row.seenAt ?? now,
			doneAt: status.isDone ? (row.doneAt ?? now) : null,
		}),
		...(priority !== undefined && { priority }),
		...(assigneeId !== undefined && { assigneeId }),
	};
	const entries = [
		...(status ? [{ ...entry, kind: "status" as const, fromValue: row.status, toValue: status.key }] : []),
		...(priority === undefined
			? []
			: [{ ...entry, kind: "priority" as const, fromValue: row.priority, toValue: priority }]),
		...(assigneeId === undefined
			? []
			: [{ ...entry, kind: "assignee" as const, fromValue: row.assigneeId, toValue: assigneeId }]),
	];
	const updated = db.update(reports).set(set).where(eq(reports.id, row.id)).returning().get();
	db.insert(reportActivity).values(entries).run();
	return updated;
}

/**
 * Changes a report's status, priority and assignee in one transaction, with one activity entry (`from`, `to`,
 * `userId`) per field that really changes. A status change dates it; leaving `new` sets the seen date once; reaching
 * a done status sets the done date (kept from one done status to another), leaving the done ones clears it. The
 * assignee must write the project's reports. A refused change writes nothing. `row` must have been read by the same
 * synchronous handler.
 */
export function changeReport(
	db: HubDatabase,
	row: ReportRow,
	userId: string | null,
	changes: ReportChanges,
): { row: ReportRow } | ChangeRefusal {
	return db.transaction(() => {
		const resolved = resolveChanges(db, row, changes);
		return "unknown" in resolved ? resolved : { row: writeChanges(db, row, userId, resolved) };
	});
}

/**
 * `changeReport()` on several reports in one transaction, all or nothing: every change is checked before anything
 * is written, so one refusal (an assignee who does not write one of the projects' reports) leaves every report as it was.
 */
export function changeReports(
	db: HubDatabase,
	rows: ReportRow[],
	userId: string | null,
	changes: ReportChanges,
): { rows: ReportRow[] } | ChangeRefusal {
	return db.transaction(() => {
		const checked: { row: ReportRow; resolved: Resolved }[] = [];
		for (const row of rows) {
			const resolved = resolveChanges(db, row, changes);
			if ("unknown" in resolved) return resolved;
			checked.push({ row, resolved });
		}
		return { rows: checked.map(({ row, resolved }) => writeChanges(db, row, userId, resolved)) };
	});
}

/**
 * Deletes reports with their history (by foreign key), then, once that is committed, their screenshot files. `rows`
 * must have been read by the same synchronous handler.
 */
export function deleteReports(db: HubDatabase, dataDir: string, rows: ReportRow[]): void {
	db.delete(reports)
		.where(
			inArray(
				reports.id,
				rows.map((row) => row.id),
			),
		)
		.run();
	for (const row of rows) if (row.hasScreenshot) rmSync(screenshotPath(dataDir, row.id), { force: true });
}

/**
 * Opening a `new` report makes it `seen` (spec §5.2), with its activity entry; any other report is left as it is,
 * so calling it again changes nothing.
 */
export function markReportSeen(db: HubDatabase, row: ReportRow, userId: string | null): ReportRow {
	if (row.status !== "new") return row;
	const result = changeReport(db, row, userId, { status: "seen" });
	if ("unknown" in result) throw new Error("The locked status seen is missing");
	return result.row;
}
