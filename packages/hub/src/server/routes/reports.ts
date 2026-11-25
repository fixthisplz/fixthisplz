import { readFile } from "node:fs/promises";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import { reportSorts } from "../../shared/inbox.js";
import {
	prioritySchema,
	reportActivityEntrySchema,
	reportDetailSchema,
	reportSummarySchema,
	statusSchema,
} from "../../shared/reports.js";
import { type Actor, can } from "../access.js";
import type { RouteDeps } from "../app.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv, SignedIn } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import {
	changeReport,
	countUnread,
	decodeReportCursor,
	describeReport,
	findReport,
	listPriorities,
	listReportActivity,
	listReports,
	listStatuses,
	markReportSeen,
	REPORTS_PAGE_SIZE,
	type ReportRow,
} from "../reports.js";
import { screenshotPath } from "../screenshots.js";

const tags = ["Reports"];
const params = z.object({ id: z.coerce.number().int().positive() });
// A query parameter given once arrives as a string, given several times as an array.
const oneOrMany = (description: string) =>
	z
		.union([z.string(), z.array(z.string())])
		.transform((value) => (Array.isArray(value) ? value : [value]))
		.optional()
		.describe(description);
const listQuery = z.object({
	project: z.coerce.number().int().positive().optional().describe("Only this project's reports"),
	status: oneOrMany("Only reports in one of these statuses (repeat the parameter for several)"),
	priority: oneOrMany("Only reports with one of these priorities (repeat the parameter for several)"),
	inbox: z.enum(["true", "false"]).optional().describe("`true`: only the reports to triage (`new` and `seen`)"),
	from: z.iso.datetime({ offset: true }).optional().describe("Created at or after this date-time"),
	to: z.iso.datetime({ offset: true }).optional().describe("Created before this date-time"),
	sort: z.enum(reportSorts).default("newest").describe("Newest or oldest first, or highest priority first"),
	cursor: z.string().max(200).optional().describe("The `nextCursor` of the previous page, with the same sort"),
	limit: z.coerce.number().int().min(1).max(REPORTS_PAGE_SIZE).default(REPORTS_PAGE_SIZE),
});
const changesSchema = z
	.strictObject({
		status: z.string().max(100).optional().describe("A status key (`GET /statuses`)"),
		priority: z.string().max(100).optional().describe("A priority key (`GET /priorities`)"),
	})
	.refine((changes) => Object.keys(changes).length > 0, { message: "Change at least one field" });

const json = <T extends z.ZodType>(schema: T, description: string) => ({
	description,
	content: { "application/json": { schema } },
});
const detailResponse = json(reportDetailSchema, "The report");
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const invalid = errorResponse("Invalid request (`hub_invalid_request`)");
const hidden = errorResponse("No such report, or none the caller may read (`hub_not_found`)");

const listRoute = createRoute({
	method: "get",
	path: "/api/v1/reports",
	tags,
	summary: "The reports of the projects where the caller reads reports, filtered, sorted, a page at a time",
	middleware: [requireSignedIn] as const,
	request: { query: listQuery },
	responses: {
		200: json(
			z.object({
				reports: z.array(reportSummarySchema),
				nextCursor: z.string().nullable().describe("Pass it as `cursor` for the next page; null on the last"),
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
	summary: "Change a report's status and priority (reports: write)",
	description: "Each field that changes gets a history entry with its old and new value.",
	middleware: [requireSignedIn] as const,
	request: {
		params,
		body: { content: { "application/json": { schema: changesSchema } }, required: true },
	},
	responses: {
		200: detailResponse,
		400: errorResponse("Invalid body, or no such status or priority (`hub_invalid_request`)"),
		401: signedOut,
		403: errorResponse(
			"The caller reads the report but may not change it (`hub_forbidden`), or the write is not from the hub's pages",
		),
		404: hidden,
	},
});

const activityRoute = createRoute({
	method: "get",
	path: "/api/v1/reports/{id}/activity",
	tags,
	summary: "A report's history, oldest first (reports: read)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: json(z.object({ activity: z.array(reportActivityEntrySchema) }), "The history"),
		400: invalid,
		401: signedOut,
		404: hidden,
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
	summary: "The hub's statuses in board order (anyone signed in)",
	middleware: [requireSignedIn] as const,
	responses: { 200: json(z.object({ statuses: z.array(statusSchema) }), "The statuses"), 401: signedOut },
});

const prioritiesRoute = createRoute({
	method: "get",
	path: "/api/v1/priorities",
	tags: ["Tracker settings"],
	summary: "The hub's priorities, lowest first (anyone signed in)",
	middleware: [requireSignedIn] as const,
	responses: { 200: json(z.object({ priorities: z.array(prioritySchema) }), "The priorities"), 401: signedOut },
});

type Opened = { refusal: "hidden" | "forbidden" } | { refusal?: undefined; actor: Actor; row: ReportRow };

/**
 * Reports, their history and screenshot, and the tracker's statuses and priorities (spec §7.2). A report is hidden
 * (404) from whoever cannot read its project's reports, even with other rights there, so its id does not leak; a
 * reader who may not change it gets 403.
 */
export function reportRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, config, reporterEmail } = deps;

	function openReport(signedIn: SignedIn, id: number, level: "read" | "write"): Opened {
		const actor = actorOf(db, signedIn);
		const row = findReport(db, id);
		if (!row || !can(actor, row.projectId, "reports", "read")) return { refusal: "hidden" };
		return can(actor, row.projectId, "reports", level) ? { actor, row } : { refusal: "forbidden" };
	}
	const hiddenReport = (c: Context) => fail(c, hubErrors.notFound, "No such report.");

	app.openapi(listRoute, (c) => {
		const actor = actorOf(db, c.var.signedIn);
		const query = c.req.valid("query");
		const after = query.cursor === undefined ? undefined : decodeReportCursor(query.sort, query.cursor);
		if (query.cursor !== undefined && !after) {
			return fail(c, hubErrors.invalidRequest, "cursor: not a cursor of this sort; start from the first page.");
		}
		const page = listReports(db, actor, {
			sort: query.sort,
			limit: query.limit,
			after,
			projectId: query.project,
			statuses: query.status,
			priorities: query.priority,
			inbox: query.inbox === "true",
			createdFrom: query.from === undefined ? undefined : new Date(query.from),
			createdBefore: query.to === undefined ? undefined : new Date(query.to),
		});
		return c.json(page, 200);
	});

	// Before `/reports/{id}`, whose id would refuse the path.
	app.openapi(unreadRoute, (c) => c.json({ count: countUnread(db, actorOf(db, c.var.signedIn)) }, 200));

	app.openapi(getRoute, (c) => {
		const opened = openReport(c.var.signedIn, c.req.valid("param").id, "read");
		if (opened.refusal) return hiddenReport(c);
		return c.json(describeReport(opened.row, reporterEmail), 200);
	});

	app.openapi(seenRoute, (c) => {
		const opened = openReport(c.var.signedIn, c.req.valid("param").id, "read");
		if (opened.refusal) return hiddenReport(c);
		return c.json(describeReport(markReportSeen(db, opened.row, opened.actor.id), reporterEmail), 200);
	});

	app.openapi(patchRoute, (c) => {
		const opened = openReport(c.var.signedIn, c.req.valid("param").id, "write");
		if (opened.refusal === "hidden") return hiddenReport(c);
		if (opened.refusal) return fail(c, hubErrors.forbidden, "Your rights on this project do not allow this.");
		const result = changeReport(db, opened.row, opened.actor.id, c.req.valid("json"));
		if ("unknown" in result) return fail(c, hubErrors.invalidRequest, `${result.unknown}: no such ${result.unknown}.`);
		return c.json(describeReport(result.row, reporterEmail), 200);
	});

	app.openapi(activityRoute, (c) => {
		const opened = openReport(c.var.signedIn, c.req.valid("param").id, "read");
		if (opened.refusal) return hiddenReport(c);
		return c.json({ activity: listReportActivity(db, opened.row.id) }, 200);
	});

	app.openapi(screenshotRoute, async (c) => {
		const opened = openReport(c.var.signedIn, c.req.valid("param").id, "read");
		if (opened.refusal) return hiddenReport(c);
		if (!opened.row.hasScreenshot) return fail(c, hubErrors.notFound, "This report has no screenshot.");
		const bytes = await readFile(screenshotPath(config.dataDir, opened.row.id));
		return c.body(new Uint8Array(bytes), 200, {
			"content-type": "image/jpeg",
			"cache-control": "private, no-store",
			"x-content-type-options": "nosniff",
		});
	});

	app.openapi(statusesRoute, (c) => c.json({ statuses: listStatuses(db) }, 200));

	app.openapi(prioritiesRoute, (c) => c.json({ priorities: listPriorities(db) }, 200));
}
