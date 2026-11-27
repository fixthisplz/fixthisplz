import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import {
	erasureResultSchema,
	reporterEraseSchema,
	reporterExportSchema,
	reporterSearchResultSchema,
	reporterSearchSchema,
	retentionPreviewSchema,
} from "../../shared/privacy.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv, SignedIn } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import { enqueue } from "../jobs/queue.js";
import { chosenReports, eraseReporter, exportReporter, findReporterReports } from "../privacy.js";
import { previewRetention } from "../retention.js";
import { readPrivacySettings } from "../settings.js";

const tags = ["Privacy"];
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const notAdmin = errorResponse(
	"Not an admin (`hub_forbidden`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const changed = errorResponse(
	"A chosen report is no longer one the search finds (`hub_privacy_changed`): search again",
);
const body = <T extends z.ZodType>(schema: T) => ({
	body: { content: { "application/json": { schema } }, required: true },
});
const answer = <T extends z.ZodType>(description: string, schema: T) => ({
	description,
	content: { "application/json": { schema } },
});

const previewRoute = createRoute({
	method: "get",
	path: "/api/v1/privacy/retention/preview",
	tags,
	summary: "What the next retention run would remove now, by kind (admin)",
	middleware: [requireSignedIn] as const,
	responses: { 200: answer("The counts", retentionPreviewSchema), 401: signedOut, 403: notAdmin },
});

const runRoute = createRoute({
	method: "post",
	path: "/api/v1/privacy/retention/run",
	tags,
	summary: "Apply the retention at once rather than at the daily maintenance (admin)",
	description: "Queues the `privacy.retention` job, once: asking again while it waits answers 202 too.",
	middleware: [requireSignedIn] as const,
	responses: { 202: answer("Queued", z.object({})), 401: signedOut, 403: notAdmin },
});

const searchRoute = createRoute({
	method: "post",
	path: "/api/v1/privacy/reporter/search",
	tags,
	summary: "The reports a reporter's address left, and those mentioning it (admin)",
	description:
		"In every project; the case and spaces of the address do not matter. The address is only ever sent in this body: never in a URL, the log or the audit.",
	middleware: [requireSignedIn] as const,
	request: body(reporterSearchSchema.meta({ example: { email: "claire@example.fr" } })),
	responses: {
		200: answer("The reports found", reporterSearchResultSchema),
		400: errorResponse("Not an e-mail address (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
	},
});

const exportRoute = createRoute({
	method: "post",
	path: "/api/v1/privacy/reporter/export",
	tags,
	summary: "A ZIP of the chosen reports for the reporter (admin)",
	description:
		"`reports.json` and the screenshots of the address's own reports; never another reporter's data nor the team's names or e-mails. The team's notes only with `includeNotes`, their authors shown as Team member.",
	middleware: [requireSignedIn] as const,
	request: body(
		reporterExportSchema.meta({ example: { email: "claire@example.fr", reportIds: [12], includeNotes: false } }),
	),
	responses: {
		200: {
			description: "The archive, as an attachment named `fixthisplz-reporter-<date>.zip`",
			content: { "application/zip": { schema: z.string().openapi({ format: "binary" }) } },
		},
		400: errorResponse("Invalid body (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
		409: changed,
	},
});

const eraseRoute = createRoute({
	method: "post",
	path: "/api/v1/privacy/reporter/erase",
	tags,
	summary: "Erase the chosen reports: delete them, or keep them anonymised (admin)",
	description:
		"Both modes remove the reporter's e-mail, screenshot and the queue's copies; anonymising keeps the number, status, priority, assignee, history and notes. Recorded in the erasure ledger, applied again after a restore.",
	middleware: [requireSignedIn] as const,
	request: body(reporterEraseSchema.meta({ example: { email: "claire@example.fr", reportIds: [12], mode: "delete" } })),
	responses: {
		200: answer("How many reports were erased", erasureResultSchema),
		400: errorResponse("Invalid body (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
		409: changed,
	},
});

/** Settings → Privacy (spec §11.2, §11.3): the retention's preview and Apply now, and the reporter requests; admins only. */
export function privacyRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, config, log, reporterEmail, screenshotSealer, queue } = deps;
	const admin = (c: { var: { signedIn: SignedIn } }) => {
		const actor = actorOf(db, c.var.signedIn);
		return isAdmin(actor) ? actor : undefined;
	};
	const refuse = (c: Context) => fail(c, hubErrors.forbidden, "Only an admin handles privacy.");
	const refuseChanged = (c: Context) =>
		fail(c, hubErrors.privacyChanged, "The reports found changed since the search. Search again.");

	app.openapi(previewRoute, (c) => {
		if (!admin(c)) return refuse(c);
		return c.json(previewRetention(db, readPrivacySettings(db), new Date()), 200);
	});

	app.openapi(runRoute, (c) => {
		if (!admin(c)) return refuse(c);
		db.transaction((tx) => enqueue(tx, { kind: "privacy.retention", payload: {}, dedupeKey: "privacy:retention" }));
		queue.poke();
		return c.json({}, 202);
	});

	app.openapi(searchRoute, (c) => {
		const actor = admin(c);
		if (!actor) return refuse(c);
		const found = findReporterReports(db, reporterEmail, c.req.valid("json").email);
		recordAudit(db, {
			actor: actor.id,
			action: "privacy.searched",
			data: { reports: found.reports.length, mentioned: found.mentioned.length },
		});
		return c.json(found, 200);
	});

	app.openapi(exportRoute, async (c) => {
		const actor = admin(c);
		if (!actor) return refuse(c);
		const { email, reportIds, includeNotes } = c.req.valid("json");
		const chosen = chosenReports(db, reporterEmail, email, reportIds);
		if (!chosen) return refuseChanged(c);
		const now = new Date();
		const zip = await exportReporter(
			{ db, dataDir: config.dataDir, crypto: reporterEmail, sealer: screenshotSealer },
			chosen,
			includeNotes,
			now,
		);
		recordAudit(db, {
			actor: actor.id,
			action: "privacy.exported",
			data: { count: reportIds.length, reportIds, includeNotes },
		});
		return c.body(new Uint8Array(zip), 200, {
			"content-type": "application/zip",
			"content-disposition": `attachment; filename="fixthisplz-reporter-${now.toISOString().slice(0, 10)}.zip"`,
			"cache-control": "no-store",
		});
	});

	app.openapi(eraseRoute, (c) => {
		const actor = admin(c);
		if (!actor) return refuse(c);
		const { email, reportIds, mode } = c.req.valid("json");
		if (!chosenReports(db, reporterEmail, email, reportIds)) return refuseChanged(c);
		const erased = eraseReporter({ db, dataDir: config.dataDir, log }, actor.id, reportIds, mode, new Date());
		return c.json({ erased }, 200);
	});
}
