import { and, asc, count, desc, eq, gte, inArray, isNull, lt, min, or, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { INBOX_STATUSES, type ReportSort } from "../shared/inbox.js";
import type { Priority, ReportDetail, ReportSummary, Status } from "../shared/reports.js";
import { type Actor, can, loadActor, visibleProjects } from "./access.js";
import { recordAudit } from "./audit.js";
import { toCsv } from "./csv.js";
import type { HubDatabase } from "./db/database.js";
import { priorities, projects, reportActivity, reports, statuses, user } from "./db/schema/index.js";
import { forgetReportsInQueue } from "./notify/deliveries.js";
import { queueReportChanges } from "./notify/events.js";
import type { ReporterEmailCrypto } from "./reporter-email.js";
import { hasScreenshotFile, removeScreenshot } from "./screenshots.js";
import { searchQuery } from "./search.js";

/** A `reports` row. */
export type ReportRow = typeof reports.$inferSelect;

/** The most reports a list answers at once (spec §9). */
export const REPORTS_PAGE_SIZE = 50;

/** The length of a summary's excerpt, `…` included, in characters. */
export const EXCERPT_LENGTH = 160;

/**
 * Where a page of the list ends, as the sort's keys of its last report: `[createdAt ms, id]`,
 * `[priority position, createdAt ms, id]` by priority, or `[board position, id]` in board order. The id tells apart
 * reports created in the same millisecond.
 */
export type ReportCursor = number[];

/** What `listReports()` keeps and how it orders them; every filter is optional, and they all apply together. */
export interface ReportFilters {
	sort: ReportSort;
	/** At most `REPORTS_PAGE_SIZE`. */
	limit: number;
	projectId?: number;
	/** Each a key (that status in any project) or `{projectId}:{key}` (that project's); any of them. */
	statuses?: string[];
	/** As `statuses`. */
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

/** A project's statuses in board order. */
export function projectStatuses(db: HubDatabase, projectId: number): Status[] {
	return db
		.select()
		.from(statuses)
		.where(eq(statuses.projectId, projectId))
		.orderBy(asc(statuses.position), asc(statuses.key))
		.all();
}

/** A project's priorities, lowest first. */
export function projectPriorities(db: HubDatabase, projectId: number): Priority[] {
	return db
		.select()
		.from(priorities)
		.where(eq(priorities.projectId, projectId))
		.orderBy(asc(priorities.position), asc(priorities.key))
		.all();
}

/** The statuses of every project where the actor reads reports, by project id, each project's in board order. */
export function listStatuses(db: HubDatabase, actor: Actor): Status[] {
	return db
		.select()
		.from(statuses)
		.where(visibleProjects(actor, statuses.projectId, "reports", "read"))
		.orderBy(asc(statuses.projectId), asc(statuses.position), asc(statuses.key))
		.all();
}

/** The priorities of every project where the actor reads reports, by project id, each project's lowest first. */
export function listPriorities(db: HubDatabase, actor: Actor): Priority[] {
	return db
		.select()
		.from(priorities)
		.where(visibleProjects(actor, priorities.projectId, "reports", "read"))
		.orderBy(asc(priorities.projectId), asc(priorities.position), asc(priorities.key))
		.all();
}

/**
 * The top of a board column (one project, one status): a position before every card in it, 0 for an empty column.
 * A new report, and a report whose status changes, goes there.
 */
export function topOfColumn(db: HubDatabase, projectId: number, status: string): number {
	const first = db
		.select({ position: min(reports.boardPosition) })
		.from(reports)
		.where(and(eq(reports.projectId, projectId), eq(reports.status, status)))
		.get()?.position;
	return first === null || first === undefined ? 0 : first - 1;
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

// A `{projectId}:{key}` filter value names one project's status or priority; any other value a key in any project.
const SCOPED_VALUE = /^(\d+):(.+)$/;

function valueConditions(column: SQLiteColumn, values: string[]): SQL | undefined {
	return or(
		...values.map((value) => {
			const scoped = SCOPED_VALUE.exec(value);
			return scoped ? and(eq(reports.projectId, Number(scoped[1])), eq(column, scoped[2] ?? "")) : eq(column, value);
		}),
	);
}

// The reports the filters keep among those of the projects where the actor reads reports.
function filterConditions(actor: Actor, filters: ExportFilters): (SQL | undefined)[] {
	const search = filters.search === undefined ? undefined : searchQuery(filters.search);
	return [
		visibleProjects(actor, reports.projectId, "reports", "read"),
		filters.projectId === undefined ? undefined : eq(reports.projectId, filters.projectId),
		filters.statuses ? valueConditions(reports.status, filters.statuses) : undefined,
		filters.priorities ? valueConditions(reports.priority, filters.priorities) : undefined,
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
	sort === "priority"
		? [priorities.position, reports.createdAt, reports.id]
		: sort === "board"
			? [reports.boardPosition, reports.id]
			: [reports.createdAt, reports.id];

const ascending = (sort: ReportSort) => sort === "oldest" || sort === "board";

const orderOf = (sort: ReportSort) => sortKeys(sort).map((key) => (ascending(sort) ? asc(key) : desc(key)));

// A report's priority is a key of its project's list: the join needs both.
const ownPriority = and(eq(priorities.projectId, reports.projectId), eq(priorities.key, reports.priority));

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
		conditions.push(ascending(sort) ? sql`(${columns}) > (${values})` : sql`(${columns}) < (${values})`);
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
			boardPosition: reports.boardPosition,
			createdAt: reports.createdAt,
			hasScreenshot: reports.hasScreenshot,
			assigneeId: user.id,
			assigneeName: user.name,
		})
		.from(reports)
		.innerJoin(priorities, ownPriority)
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
						: sort === "board"
							? [last.boardPosition, last.id]
							: [last.createdAt.getTime(), last.id],
				)
			: null;
	return {
		reports: page.map(({ start, priorityPosition, boardPosition, createdAt, assigneeId, assigneeName, ...row }) => ({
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
 * Every report `listReports()` would show with these filters, without pages, as a CSV file (`toCsv()`) with their count: one line per
 * report under the `EXPORT_COLUMNS` header, with the project's and the assignee's names and the status and priority
 * keys.
 */
export function exportReports(db: HubDatabase, actor: Actor, filters: ExportFilters): { csv: string; count: number } {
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
		.innerJoin(priorities, ownPriority)
		.leftJoin(user, eq(user.id, reports.assigneeId))
		.where(and(...filterConditions(actor, filters)))
		.orderBy(...orderOf(filters.sort))
		.all();
	const csv = toCsv([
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
	return { csv, count: rows.length };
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
 * A report in full; the e-mail is decrypted, so answer it only to someone who reads the project's reports. The hub
 * starts only with a secret that opens every sealed e-mail (`startSecurity()`). `dataDir` tells whether its
 * screenshot file is still there.
 */
export function describeReport(row: ReportRow, reporterEmail: ReporterEmailCrypto, dataDir: string): ReportDetail {
	return {
		id: row.id,
		projectId: row.projectId,
		number: row.number,
		createdAt: row.createdAt.toISOString(),
		description: row.description,
		pageUrl: row.pageUrl,
		context: { ...row.context },
		hasScreenshot: row.hasScreenshot,
		reporterEmail: row.reporterEmailEnc === null ? null : reporterEmail.decrypt(row.reporterEmailEnc),
		status: row.status,
		priority: row.priority,
		assigneeId: row.assigneeId,
		seenAt: iso(row.seenAt),
		statusChangedAt: iso(row.statusChangedAt),
		doneAt: iso(row.doneAt),
		screenshotRemovedAt: iso(row.screenshotRemovedAt),
		reporterEmailRemovedAt: iso(row.reporterEmailRemovedAt),
		anonymisedAt: iso(row.anonymisedAt),
		screenshotMissing: row.hasScreenshot && !hasScreenshotFile(dataDir, row.id),
	};
}

/** What `changeReport()` may change; `assigneeId` null unassigns. */
export interface ReportChanges {
	status?: string;
	priority?: string;
	assigneeId?: string | null;
}

/**
 * Whether a change tells the team (spec §10): `true` for what someone does (the reports routes), `false` for what the
 * system does (an unassignment because rights changed, marking a report seen).
 */
export interface NotifyOption {
	notify: boolean;
}

/**
 * Why a change is refused: the status or priority is not one of the report's project, or the assignee does not write
 * its reports.
 */
export type ChangeRefusal = { unknown: "status" | "priority" | "assignee" };

type Resolved = { status?: Status; priority?: string; assigneeId?: string | null };

// Whether the user may be given the project's reports: they write them, as `can()` decides (spec §6.3).
function canBeAssigned(db: HubDatabase, userId: string, projectId: number): boolean {
	const assignee = loadActor(db, userId);
	return assignee !== undefined && can(assignee, projectId, "reports", "write");
}

// The fields of `changes` that really change this report, checked against its project's lists; reads only.
function resolveChanges(db: HubDatabase, row: ReportRow, changes: ReportChanges): Resolved | ChangeRefusal {
	const statusKey = changes.status === row.status ? undefined : changes.status;
	const status =
		statusKey === undefined
			? undefined
			: db
					.select()
					.from(statuses)
					.where(and(eq(statuses.projectId, row.projectId), eq(statuses.key, statusKey)))
					.get();
	if (statusKey !== undefined && !status) return { unknown: "status" };
	const priority = changes.priority === row.priority ? undefined : changes.priority;
	const ownsPriority = (key: string) =>
		db
			.select()
			.from(priorities)
			.where(and(eq(priorities.projectId, row.projectId), eq(priorities.key, key)))
			.get();
	if (priority !== undefined && !ownsPriority(priority)) return { unknown: "priority" };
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
			boardPosition: topOfColumn(db, row.projectId, status.key),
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
 * `userId`) per field that really changes. The status and priority are keys of its project's lists. A status change
 * dates it and puts it at the top of its new board column (`topOfColumn()`; the board's drop sets the place after,
 * `placeReport()`); leaving `new` sets the seen date once; reaching
 * a done status sets the done date (kept from one done status to another), leaving the done ones clears it. The
 * assignee must write the project's reports. With `notify`, the status and assignment events are queued in the same
 * transaction (`queueReportChanges()`). A refused change writes nothing. `row` must have been read by the same
 * synchronous handler.
 */
export function changeReport(
	db: HubDatabase,
	row: ReportRow,
	userId: string | null,
	changes: ReportChanges,
	{ notify }: NotifyOption,
): { row: ReportRow } | ChangeRefusal {
	return db.transaction(() => {
		const resolved = resolveChanges(db, row, changes);
		if ("unknown" in resolved) return resolved;
		const after = writeChanges(db, row, userId, resolved);
		if (notify) queueReportChanges(db, userId, [{ before: row, after }]);
		return { row: after };
	});
}

/**
 * `changeReport()` on several reports in one transaction, all or nothing: every change is checked before anything
 * is written, so one refusal (an assignee who does not write one of the projects' reports) leaves every report as it was.
 * With `notify`, one event per project and kind of change covers every report.
 */
export function changeReports(
	db: HubDatabase,
	rows: ReportRow[],
	userId: string | null,
	changes: ReportChanges,
	{ notify }: NotifyOption,
): { rows: ReportRow[] } | ChangeRefusal {
	return db.transaction(() => {
		const checked: { row: ReportRow; resolved: Resolved }[] = [];
		for (const row of rows) {
			const resolved = resolveChanges(db, row, changes);
			if ("unknown" in resolved) return resolved;
			checked.push({ row, resolved });
		}
		const written = checked.map(({ row, resolved }) => ({
			before: row,
			after: writeChanges(db, row, userId, resolved),
		}));
		if (notify) queueReportChanges(db, userId, written);
		return { rows: written.map(({ after }) => after) };
	});
}

// The report `afterId` when it is another report of the board column (`row`'s project, `status`), else undefined.
function cardOfColumn(db: HubDatabase, afterId: number, row: ReportRow, status: string): ReportRow | undefined {
	const after = findReport(db, afterId);
	return after && after.id !== row.id && after.projectId === row.projectId && after.status === status
		? after
		: undefined;
}

/**
 * Puts a report in its board column right after the report `afterId`, or at the top with null; the other cards keep
 * their order. `afterId` must be another report of the same column (`"after"`). `row` must have been read by the same
 * synchronous handler.
 */
export function moveReportAfter(db: HubDatabase, row: ReportRow, afterId: number | null): "after" | undefined {
	return db.transaction(() => {
		if (afterId === null) {
			db.update(reports)
				.set({ boardPosition: topOfColumn(db, row.projectId, row.status) })
				.where(eq(reports.id, row.id))
				.run();
			return undefined;
		}
		const after = cardOfColumn(db, afterId, row, row.status);
		if (!after) return "after";
		// Renumbers the column in its new order, the moved card sorted as if it were the one before it, just after it.
		const moved = sql`${reports.id} = ${row.id}`;
		db.run(sql`
			UPDATE ${reports} SET board_position = ordered.position
			FROM (
				SELECT ${reports.id} AS id, row_number() OVER (ORDER BY
					CASE WHEN ${moved} THEN ${after.boardPosition} ELSE ${reports.boardPosition} END,
					CASE WHEN ${moved} THEN ${after.id} ELSE ${reports.id} END,
					${moved}
				) AS position
				FROM ${reports}
				WHERE ${reports.projectId} = ${row.projectId} AND ${reports.status} = ${row.status}
			) AS ordered
			WHERE ${reports.id} = ordered.id`);
		return undefined;
	});
}

/** Where a board drop puts a report: right after the card `after` (null: the top) of the column of `status`. */
export interface ReportPlace {
	after: number | null;
	/** A status of the report's project; without it, or with its own, the card stays in its column. */
	status?: string;
}

/**
 * A board drop, in one transaction: with another status, changes it as `changeReport()` does (history entry, dates,
 * top of the new column), then puts the card right after `after` (`moveReportAfter()`). The status must be one of the
 * project's (`{ unknown: "status" }`), checked first; `after` must be another report of the target column
 * (`"after"`). With `notify`, a status change queues its event. A refusal writes nothing. `row` must have been read by
 * the same synchronous handler.
 */
export function placeReport(
	db: HubDatabase,
	row: ReportRow,
	userId: string | null,
	{ after, status }: ReportPlace,
	{ notify }: NotifyOption,
): ChangeRefusal | "after" | undefined {
	return db.transaction(() => {
		const resolved = resolveChanges(db, row, { status });
		if ("unknown" in resolved) return resolved;
		if (after !== null && !cardOfColumn(db, after, row, resolved.status?.key ?? row.status)) return "after";
		const updated = writeChanges(db, row, userId, resolved);
		if (notify) queueReportChanges(db, userId, [{ before: row, after: updated }]);
		// A status change already put the card at the top.
		if (after !== null || !resolved.status) moveReportAfter(db, updated, after);
		return undefined;
	});
}

/**
 * Deletes these reports in the caller's transaction, with what goes by foreign key (history, notes, mentions, bell
 * notifications), their search entry (trigger) and the queue's copies (`forgetReportsInQueue()`). Their screenshot
 * files stay: remove them with `removeScreenshot()` once the transaction is committed.
 */
export function removeReportRows(tx: Pick<HubDatabase, "run" | "delete">, ids: number[]): void {
	forgetReportsInQueue(tx, ids);
	tx.delete(reports).where(inArray(reports.id, ids)).run();
}

/**
 * Deletes reports (`removeReportRows()`), recorded in the audit by `byUserId` (one entry, with the count when there
 * are several), then, once that is committed, their screenshot files. `rows` must have been read by the same
 * synchronous handler.
 */
export function deleteReports(db: HubDatabase, dataDir: string, rows: ReportRow[], byUserId: string): void {
	const [first] = rows;
	if (!first) return;
	const oneProject = rows.every((row) => row.projectId === first.projectId);
	const ids = rows.map((row) => row.id);
	db.transaction(() => {
		recordAudit(db, {
			actor: byUserId,
			action: "report.deleted",
			...(oneProject && { projectId: first.projectId }),
			...(rows.length === 1
				? { target: { kind: "report", id: first.id }, data: { number: first.number } }
				: { data: { count: rows.length, numbers: rows.map((row) => `#${row.number}`) } }),
		});
		removeReportRows(db, ids);
	});
	for (const id of ids) removeScreenshot(dataDir, id);
}

/**
 * Opening a `new` report makes it `seen` (spec §5.2), with its activity entry; any other report is left as it is,
 * so calling it again changes nothing. Notifies nobody (spec §10).
 */
export function markReportSeen(db: HubDatabase, row: ReportRow, userId: string | null): ReportRow {
	if (row.status !== "new") return row;
	const result = changeReport(db, row, userId, { status: "seen" }, { notify: false });
	if ("unknown" in result) throw new Error("The locked status seen is missing");
	return result.row;
}
