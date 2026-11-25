import { and, asc, count, desc, eq, gte, inArray, lt, type SQL, sql } from "drizzle-orm";
import { INBOX_STATUSES, type ReportSort } from "../shared/inbox.js";
import type { Priority, ReportActivityEntry, ReportDetail, ReportSummary, Status } from "../shared/reports.js";
import { type Actor, visibleProjects } from "./access.js";
import type { HubDatabase } from "./db/database.js";
import { priorities, reportActivity, reports, statuses, user } from "./db/schema/index.js";
import type { ReporterEmailCrypto } from "./reporter-email.js";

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
	/** The page after this cursor (`decodeReportCursor()`). */
	after?: ReportCursor;
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

export function findReport(db: HubDatabase, id: number): ReportRow | undefined {
	return db.select().from(reports).where(eq(reports.id, id)).get();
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
	const keys =
		sort === "priority" ? [priorities.position, reports.createdAt, reports.id] : [reports.createdAt, reports.id];
	const conditions: (SQL | undefined)[] = [
		visibleProjects(actor, reports.projectId, "reports", "read"),
		filters.projectId === undefined ? undefined : eq(reports.projectId, filters.projectId),
		filters.statuses ? inArray(reports.status, filters.statuses) : undefined,
		filters.priorities ? inArray(reports.priority, filters.priorities) : undefined,
		filters.inbox ? inArray(reports.status, [...INBOX_STATUSES]) : undefined,
		filters.createdFrom ? gte(reports.createdAt, filters.createdFrom) : undefined,
		filters.createdBefore ? lt(reports.createdAt, filters.createdBefore) : undefined,
	];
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
		})
		.from(reports)
		.innerJoin(priorities, eq(priorities.key, reports.priority))
		.where(and(...conditions))
		.orderBy(...keys.map((key) => (sort === "oldest" ? asc(key) : desc(key))))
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
		reports: page.map(({ start, priorityPosition, createdAt, ...row }) => ({
			...row,
			excerpt: excerptOf(start),
			createdAt: createdAt.toISOString(),
		})),
		nextCursor,
	};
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

/** A report's history, oldest first, with each author's name; a deleted author shows as none. */
export function listReportActivity(db: HubDatabase, reportId: number): ReportActivityEntry[] {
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
		.where(eq(reportActivity.reportId, reportId))
		.orderBy(asc(reportActivity.at), asc(reportActivity.id))
		.all()
		.map(({ at, userId, userName, ...entry }) => ({
			...entry,
			at: at.toISOString(),
			user: userId === null || userName === null ? null : { id: userId, name: userName },
		}));
}

/** What `changeReport()` may change. */
export interface ReportChanges {
	status?: string;
	priority?: string;
}

/**
 * Changes a report's status and priority in one transaction, with one activity entry (`from`, `to`, `userId`) per
 * field that really changes. A status change dates it; leaving `new` sets the seen date once; reaching a done status
 * sets the done date (kept from one done status to another), leaving the done ones clears it. A status or priority
 * that does not exist changes nothing. `row` must have been read by the same synchronous handler.
 */
export function changeReport(
	db: HubDatabase,
	row: ReportRow,
	userId: string | null,
	changes: ReportChanges,
): { row: ReportRow } | { unknown: "status" | "priority" } {
	return db.transaction((tx) => {
		const status =
			changes.status === undefined || changes.status === row.status
				? undefined
				: tx.select().from(statuses).where(eq(statuses.key, changes.status)).get();
		if (changes.status !== undefined && changes.status !== row.status && !status) return { unknown: "status" };
		const priority = changes.priority === undefined || changes.priority === row.priority ? undefined : changes.priority;
		if (priority !== undefined && !tx.select().from(priorities).where(eq(priorities.key, priority)).get()) {
			return { unknown: "priority" };
		}
		if (!status && priority === undefined) return { row };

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
		};
		const entries = [
			...(status ? [{ ...entry, kind: "status" as const, fromValue: row.status, toValue: status.key }] : []),
			...(priority === undefined
				? []
				: [{ ...entry, kind: "priority" as const, fromValue: row.priority, toValue: priority }]),
		];
		const updated = tx.update(reports).set(set).where(eq(reports.id, row.id)).returning().get();
		tx.insert(reportActivity).values(entries).run();
		return { row: updated };
	});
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
