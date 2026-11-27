import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import { reportSorts } from "../../shared/inbox.js";
import { MAX_BULK_REPORTS, MAX_SEARCH_LENGTH } from "../../shared/limits.js";
import { prioritySchema, reportDetailSchema, reportSummarySchema, statusSchema } from "../../shared/reports.js";
import { type Actor, can } from "../access.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import type { HubDatabase } from "../db/database.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv, SignedIn } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import {
	type ChangeRefusal,
	changeReport,
	changeReports,
	countUnread,
	decodeReportCursor,
	deleteReports,
	describeReport,
	type ExportFilters,
	exportReports,
	findReport,
	findReports,
	listPriorities,
	listReports,
	listStatuses,
	markReportSeen,
	placeReport,
	REPORTS_PAGE_SIZE,
	type ReportChanges,
	type ReportRow,
} from "../reports.js";
import { readScreenshot } from "../screenshots.js";

const tags = ["Reports"];
export const params = z.object({ id: z.coerce.number().int().positive() });
// A query parameter given once arrives as a string, given several times as an array.
const oneOrMany = (description: string) =>
	z
		.union([z.string(), z.array(z.string())])
		.transform((value) => (Array.isArray(value) ? value : [value]))
		.optional()
		.describe(description);
const filterQuery = z.object({
	project: z.coerce.number().int().positive().optional().describe("Only this project's reports"),
	status: oneOrMany(
		"Only reports in one of these statuses: a key (that status in any project) or `{projectId}:{key}` (that project's); repeat the parameter for several",
	).openapi({ example: ["fixed", "3:in_progress"] }),
	priority: oneOrMany(
		"Only reports with one of these priorities: a key or `{projectId}:{key}`, as `status`; repeat the parameter for several",
	).openapi({ example: ["3:high"] }),
	inbox: z.enum(["true", "false"]).optional().describe("`true`: only the reports to triage (`new` and `seen`)"),
	from: z.iso.datetime({ offset: true }).optional().describe("Created at or after this date-time"),
	to: z.iso.datetime({ offset: true }).optional().describe("Created before this date-time"),
	q: z
		.string()
		.max(MAX_SEARCH_LENGTH)
		.optional()
		.describe(
			"Only reports whose description or page holds every word (accents aside), the last one as a prefix; punctuation separates words",
		)
		.openapi({ example: "pay butt" }),
	assignee: z
		.string()
		.max(100)
		.optional()
		.describe("Only the reports assigned to this user id, or `none` for the unassigned ones")
		.openapi({ example: "none" }),
	sort: z
		.enum(reportSorts)
		.default("newest")
		.describe(
			"Newest or oldest first, highest priority first (each priority's position in its project), or a board column's order (`board`)",
		),
});
const listQuery = filterQuery.extend({
	cursor: z.string().max(200).optional().describe("The `nextCursor` of the previous page, with the same sort"),
	limit: z.coerce.number().int().min(1).max(REPORTS_PAGE_SIZE).default(REPORTS_PAGE_SIZE),
});
const key = z.string().max(100);
const statusKey = key.describe("A status key of the report's project (`GET /statuses`)");
const priorityKey = key.describe("A priority key of the report's project (`GET /priorities`)");
const assigneeId = key
	.nullable()
	.describe("A user who writes the project's reports (`GET /projects/{id}/assignees`), or null to unassign");
const changesSchema = z
	.strictObject({
		status: statusKey.optional(),
		priority: priorityKey.optional(),
		assigneeId: assigneeId.optional(),
	})
	.refine((changes) => Object.keys(changes).length > 0, { message: "Change at least one field" })
	.openapi({ example: { status: "confirmed", priority: "high", assigneeId: "Xq3nL0b2c9AaKk1mPzR8sT4u" } });
const positionSchema = z
	.strictObject({
		after: z
			.number()
			.int()
			.positive()
			.nullable()
			.describe("The report of the target column it goes right after, or null for the top"),
		status: statusKey.optional().describe("The target column's status; the report's own when left out"),
	})
	.openapi({ example: { after: 12, status: "confirmed" } });
const ids = z
	.array(z.number().int().positive())
	.min(1)
	.max(MAX_BULK_REPORTS)
	.refine((list) => new Set(list).size === list.length, { message: "Each report at most once" })
	.describe(`The reports' ids, at most ${MAX_BULK_REPORTS}`);
const bulkSchema = z
	.discriminatedUnion("action", [
		z.strictObject({ ids, action: z.literal("status"), value: statusKey }),
		z.strictObject({ ids, action: z.literal("priority"), value: priorityKey }),
		z.strictObject({ ids, action: z.literal("assignee"), value: assigneeId }),
		z.strictObject({ ids, action: z.literal("delete") }),
	])
	.openapi({ example: { ids: [12, 13], action: "status", value: "fixed" } });

export const json = <T extends z.ZodType>(schema: T, description: string) => ({
	description,
	content: { "application/json": { schema } },
});
const detailResponse = json(reportDetailSchema, "The report");
export const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
export const invalid = errorResponse("Invalid request (`hub_invalid_request`)");
export const hidden = errorResponse("No such report, or none the caller may read (`hub_not_found`)");
export const forbiddenWrite = errorResponse(
	"The caller reads the report but may not change it (`hub_forbidden`), or the write is not from the hub's pages",
);
export const jsonBody = <T extends z.ZodType>(schema: T) => ({
	content: { "application/json": { schema } },
	required: true,
});

const listRoute = createRoute({
	method: "get",
	path: "/api/v1/reports",
	tags,
	summary: "The reports of the projects where the caller reads reports, filtered, sorted, a page at a time",
	middleware: [requireSignedIn] as const,
	request: { query: listQuery },
	responses: {
		200: json(
			z
				.object({
					reports: z.array(reportSummarySchema),
					nextCursor: z.string().nullable().describe("Pass it as `cursor` for the next page; null on the last"),
				})
				.openapi({
					example: {
						reports: [
							{
								id: 12,
								projectId: 3,
								number: 12,
								excerpt: "The pay button does nothing.",
								pageUrl: "https://shop.example.com/cart",
								status: "confirmed",
								priority: "high",
								createdAt: "2026-11-24T09:30:00.000Z",
								hasScreenshot: true,
								assignee: { id: "Xq3nL0b2c9AaKk1mPzR8sT4u", name: "Ada Admin" },
							},
						],
						nextCursor: null,
					},
				}),
			"A page of reports",
		),
		400: errorResponse("Invalid filter or cursor (`hub_invalid_request`)"),
		401: signedOut,
	},
});

const unreadRoute = createRoute({
	method: "get",
	path: "/api/v1/reports/unread",
	tags,
	summary: "How many `new` reports the caller can read (the rail's count)",
	middleware: [requireSignedIn] as const,
	responses: { 200: json(z.object({ count: z.number().int() }), "The count"), 401: signedOut },
});

const csvRoute = createRoute({
	method: "get",
	path: "/api/v1/reports.csv",
	tags,
	summary: "Every report the list would show with these filters, as a CSV file (reports: read)",
	description:
		"No pages: every matching report of the projects where the caller reads reports. UTF-8 with a byte order mark, `,` between quoted fields (RFC 4180), CRLF line ends; a value starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` so spreadsheets do not run it. Columns: project, number, created_at, status, priority, assignee, description, page_url; never the reporter's e-mail.",
	middleware: [requireSignedIn] as const,
	request: { query: filterQuery },
	responses: {
		200: {
			description: "The file, as an attachment named `fixthisplz-reports-<date>.csv`",
			content: {
				"text/csv": {
					schema: z.string().openapi({
						example:
							'\uFEFF"project","number","created_at","status","priority","assignee","description","page_url"\r\n"Shop","12","2026-11-24T09:30:00.000Z","confirmed","high","Ada Admin","The pay button does nothing.","https://shop.example.com/cart"\r\n',
					}),
				},
			},
		},
		400: errorResponse("Invalid filter (`hub_invalid_request`)"),
		401: signedOut,
	},
});

const getRoute = createRoute({
	method: "get",
	path: "/api/v1/reports/{id}",
	tags,
	summary: "One report in full, with the reporter's e-mail (reports: read)",
	description: "Reading it does not change its status: the dashboard marks it seen with `POST /reports/{id}/seen`.",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: { 200: detailResponse, 400: invalid, 401: signedOut, 404: hidden },
});

const seenRoute = createRoute({
	method: "post",
	path: "/api/v1/reports/{id}/seen",
	tags,
	summary: "Mark a report opened: a `new` one becomes `seen` (reports: read)",
	description: "Idempotent: a report that already left `new` is left as it is.",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: detailResponse,
		400: invalid,
		401: signedOut,
		403: errorResponse("The write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)"),
		404: hidden,
	},
});

const patchRoute = createRoute({
	method: "patch",
	path: "/api/v1/reports/{id}",
	tags,
	summary: "Change a report's status, priority and assignee (reports: write)",
	description:
		"Each field that changes gets a history entry with its old and new value (user ids for the assignee). The status and priority are keys of the report's project; a new status puts it at the top of that board column. The assignee must write the project's reports.",
	middleware: [requireSignedIn] as const,
	request: { params, body: jsonBody(changesSchema) },
	responses: {
		200: detailResponse,
		400: errorResponse(
			"Invalid body, no such status or priority in the report's project, or an assignee who does not write the project's reports (`hub_invalid_request`)",
		),
		401: signedOut,
		403: forbiddenWrite,
		404: hidden,
	},
});

const deleteRoute = createRoute({
	method: "delete",
	path: "/api/v1/reports/{id}",
	tags,
	summary: "Delete a report with its history and screenshot (reports: write)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: { 204: { description: "Deleted" }, 400: invalid, 401: signedOut, 403: forbiddenWrite, 404: hidden },
});

const positionRoute = createRoute({
	method: "put",
	path: "/api/v1/reports/{id}/position",
	tags,
	summary: "Move a report's card on its board, within its column or to another one (reports: write)",
	description:
		"A column is the report's project and a status (`GET /reports?project=…&status=…&sort=board`); the other cards keep their order. Without `status`, or with the report's own, moves the card within its column. With another status of its project, moves it to that column right after `after` (null: the top): the status changes as with `PATCH` (history entry, status, seen and done dates) and the place is set in the same transaction.",
	middleware: [requireSignedIn] as const,
	request: { params, body: jsonBody(positionSchema) },
	responses: {
		204: { description: "Moved" },
		400: errorResponse(
			"Invalid body, `status` is not one of the project's, or `after` is not another report of the target column (`hub_invalid_request`)",
		),
		401: signedOut,
		403: forbiddenWrite,
		404: hidden,
	},
});

const bulkRoute = createRoute({
	method: "post",
	path: "/api/v1/reports/bulk",
	tags,
	summary: "Change the status, priority or assignee of several reports, or delete them (reports: write)",
	description:
		"All or nothing, in one transaction: nothing changes unless the caller writes every report's project and the value fits every report (a status or priority key of each report's project). Each report that changes gets its history entry.",
	middleware: [requireSignedIn] as const,
	request: { body: jsonBody(bulkSchema) },
	responses: {
		204: { description: "Done" },
		400: errorResponse(
			"Invalid body, a status or priority missing from one report's project, or an assignee who does not write one of the projects' reports (`hub_invalid_request`)",
		),
		401: signedOut,
		403: errorResponse(
			"The caller reads every report but may not change one of them (`hub_forbidden`), or the write is not from the hub's pages",
		),
		404: errorResponse("One of the reports does not exist or is not one the caller may read (`hub_not_found`)"),
	},
});

const screenshotRoute = createRoute({
	method: "get",
	path: "/api/v1/reports/{id}/screenshot.jpg",
	tags,
	summary: "A report's screenshot (reports: read)",
	description: "Private: never cached, never under a public path.",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: {
			description: "The JPEG the reporter sent",
			content: { "image/jpeg": { schema: z.string().openapi({ format: "binary" }) } },
		},
		400: invalid,
		401: signedOut,
		404: errorResponse("No such report for the caller, or it has no screenshot (`hub_not_found`)"),
	},
});

const statusesRoute = createRoute({
	method: "get",
	path: "/api/v1/statuses",
	tags: ["Tracker settings"],
	summary: "The statuses of every project where the caller reads reports, by project, each in board order",
	description:
		"Each with its `projectId`; keys are unique within a project only. Changed under `/projects/{id}/statuses`.",
	middleware: [requireSignedIn] as const,
	responses: { 200: json(z.object({ statuses: z.array(statusSchema) }), "The statuses"), 401: signedOut },
});

const prioritiesRoute = createRoute({
	method: "get",
	path: "/api/v1/priorities",
	tags: ["Tracker settings"],
	summary: "The priorities of every project where the caller reads reports, by project, each lowest first",
	description:
		"Each with its `projectId`; keys are unique within a project only. Changed under `/projects/{id}/priorities`.",
	middleware: [requireSignedIn] as const,
	responses: { 200: json(z.object({ priorities: z.array(prioritySchema) }), "The priorities"), 401: signedOut },
});

// The list's filters as `listReports()` and `exportReports()` take them.
function filtersOf(query: z.infer<typeof filterQuery>): ExportFilters {
	return {
		sort: query.sort,
		projectId: query.project,
		statuses: query.status,
		priorities: query.priority,
		inbox: query.inbox === "true",
		createdFrom: query.from === undefined ? undefined : new Date(query.from),
		createdBefore: query.to === undefined ? undefined : new Date(query.to),
		search: query.q,
		assigneeId: query.assignee === undefined ? undefined : query.assignee === "none" ? null : query.assignee,
	};
}

export type Refusal = "hidden" | "forbidden";
type Opened = { refusal: Refusal } | { refusal?: undefined; actor: Actor; row: ReportRow };

// Hidden (404) from whoever cannot read the project's reports; forbidden (403) to a reader when `level` is write.
function refusalOn(actor: Actor, row: ReportRow, level: "read" | "write"): Refusal | undefined {
	if (!can(actor, row.projectId, "reports", "read")) return "hidden";
	return can(actor, row.projectId, "reports", level) ? undefined : "forbidden";
}

/** The report and the caller, or why the caller may not act on it: `refusalOn()` at this level. */
export function openReportFor(db: HubDatabase, signedIn: SignedIn, id: number, level: "read" | "write"): Opened {
	const actor = actorOf(db, signedIn);
	const row = findReport(db, id);
	if (!row) return { refusal: "hidden" };
	const refusal = refusalOn(actor, row, level);
	return refusal ? { refusal } : { actor, row };
}

export const hiddenReport = (c: Context) => fail(c, hubErrors.notFound, "No such report.");

/** Answers a refusal: 404 `hub_not_found` when hidden, 403 `hub_forbidden` otherwise. */
export const refuseReport = (c: Context, refusal: Refusal) =>
	refusal === "hidden"
		? hiddenReport(c)
		: fail(c, hubErrors.forbidden, "Your rights on this project do not allow this.");

const refusedChange: Record<ChangeRefusal["unknown"], string> = {
	status: "status: no such status in the report's project.",
	priority: "priority: no such priority in the report's project.",
	assignee: "assigneeId: not someone who writes this project's reports.",
};

/**
 * Reports, their screenshot, board position, bulk actions and deletion, and the lists of statuses and
 * priorities the caller reads (spec §7.2). A report is hidden
 * (404) from whoever cannot read its project's reports, even with other rights there, so its id does not leak; a
 * reader who may not change it gets 403.
 */
// What someone does through the API tells the team (spec §10); the worker is poked once it is committed.
const NOTIFY = { notify: true };

export function reportRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, config, reporterEmail, queue } = deps;

	app.openapi(listRoute, (c) => {
		const actor = actorOf(db, c.var.signedIn);
		const query = c.req.valid("query");
		const after = query.cursor === undefined ? undefined : decodeReportCursor(query.sort, query.cursor);
		if (query.cursor !== undefined && !after) {
			return fail(c, hubErrors.invalidRequest, "cursor: not a cursor of this sort; start from the first page.");
		}
		const page = listReports(db, actor, {
			limit: query.limit,
			after,
			...filtersOf(query),
		});
		return c.json(page, 200);
	});

	app.openapi(csvRoute, (c) => {
		const actor = actorOf(db, c.var.signedIn);
		const query = c.req.valid("query");
		const { csv, count } = exportReports(db, actor, filtersOf(query));
		// The filters as asked, but the search: its words may be a reporter's address.
		const { q, ...filters } = query;
		const data = { filters: { ...filters, search: q !== undefined && q.trim() !== "" }, count };
		recordAudit(db, {
			actor: actor.id,
			action: "reports.exported_csv",
			...(query.project && { projectId: query.project }),
			data,
		});
		const date = new Date().toISOString().slice(0, 10);
		return c.body(csv, 200, {
			"content-type": "text/csv; charset=utf-8",
			"content-disposition": `attachment; filename="fixthisplz-reports-${date}.csv"`,
			"cache-control": "private, no-store",
		});
	});

	// Before `/reports/{id}`, whose id would refuse the path.
	app.openapi(unreadRoute, (c) => c.json({ count: countUnread(db, actorOf(db, c.var.signedIn)) }, 200));

	app.openapi(getRoute, (c) => {
		const opened = openReportFor(db, c.var.signedIn, c.req.valid("param").id, "read");
		if (opened.refusal) return hiddenReport(c);
		return c.json(describeReport(opened.row, reporterEmail, config.dataDir), 200);
	});

	app.openapi(seenRoute, (c) => {
		const opened = openReportFor(db, c.var.signedIn, c.req.valid("param").id, "read");
		if (opened.refusal) return hiddenReport(c);
		return c.json(describeReport(markReportSeen(db, opened.row, opened.actor.id), reporterEmail, config.dataDir), 200);
	});

	app.openapi(patchRoute, (c) => {
		const opened = openReportFor(db, c.var.signedIn, c.req.valid("param").id, "write");
		if (opened.refusal) return refuseReport(c, opened.refusal);
		const result = changeReport(db, opened.row, opened.actor.id, c.req.valid("json"), NOTIFY);
		if ("unknown" in result) return fail(c, hubErrors.invalidRequest, refusedChange[result.unknown]);
		queue.poke();
		return c.json(describeReport(result.row, reporterEmail, config.dataDir), 200);
	});

	app.openapi(deleteRoute, (c) => {
		const opened = openReportFor(db, c.var.signedIn, c.req.valid("param").id, "write");
		if (opened.refusal) return refuseReport(c, opened.refusal);
		deleteReports(db, config.dataDir, [opened.row], opened.actor.id);
		return c.body(null, 204);
	});

	app.openapi(positionRoute, (c) => {
		const opened = openReportFor(db, c.var.signedIn, c.req.valid("param").id, "write");
		if (opened.refusal) return refuseReport(c, opened.refusal);
		const result = placeReport(db, opened.row, opened.actor.id, c.req.valid("json"), NOTIFY);
		if (result === "after") {
			return fail(c, hubErrors.invalidRequest, "after: not another report of the target board column.");
		}
		if (result) return fail(c, hubErrors.invalidRequest, refusedChange[result.unknown]);
		queue.poke();
		return c.body(null, 204);
	});

	app.openapi(bulkRoute, (c) => {
		const actor = actorOf(db, c.var.signedIn);
		const body = c.req.valid("json");
		const rows = findReports(db, body.ids);
		const refusals = rows.map((row) => refusalOn(actor, row, "write"));
		// A missing id is hidden too, and hidden wins over forbidden, so nothing about other projects leaks.
		if (rows.length < body.ids.length || refusals.includes("hidden")) return hiddenReport(c);
		if (refusals.includes("forbidden")) return refuseReport(c, "forbidden");
		if (body.action === "delete") {
			deleteReports(db, config.dataDir, rows, actor.id);
			return c.body(null, 204);
		}
		const changes: ReportChanges =
			body.action === "status"
				? { status: body.value }
				: body.action === "priority"
					? { priority: body.value }
					: { assigneeId: body.value };
		const result = changeReports(db, rows, actor.id, changes, NOTIFY);
		if ("unknown" in result) return fail(c, hubErrors.invalidRequest, refusedChange[result.unknown]);
		queue.poke();
		return c.body(null, 204);
	});

	app.openapi(screenshotRoute, async (c) => {
		const opened = openReportFor(db, c.var.signedIn, c.req.valid("param").id, "read");
		if (opened.refusal) return hiddenReport(c);
		if (!opened.row.hasScreenshot) return fail(c, hubErrors.notFound, "This report has no screenshot.");
		const bytes = await readScreenshot(config.dataDir, deps.screenshotSealer, opened.row.id);
		if (!bytes) return fail(c, hubErrors.notFound, "This report's screenshot is no longer available.");
		return c.body(new Uint8Array(bytes), 200, {
			"content-type": "image/jpeg",
			"cache-control": "private, no-store",
			"x-content-type-options": "nosniff",
		});
	});

	app.openapi(statusesRoute, (c) => c.json({ statuses: listStatuses(db, actorOf(db, c.var.signedIn)) }, 200));

	app.openapi(prioritiesRoute, (c) => c.json({ priorities: listPriorities(db, actorOf(db, c.var.signedIn)) }, 200));
}
