import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import {
	deliverySchema,
	newWebhookSchema,
	webhookDetailSchema,
	webhookPatchSchema,
	webhookSchema,
	webhookSecretSchema,
	webhookTestResultSchema,
} from "../../shared/webhooks.js";
import { can } from "../access.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import type { HubEnv, SignedIn } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { openProjectFor, type ProjectAllowed, refuseProject } from "../http/project-access.js";
import { requireSignedIn } from "../http/session.js";
import { describeDelivery, findDelivery, insertDelivery, listDeliveries, redeliver } from "../notify/deliveries.js";
import { eventId } from "../notify/events.js";
import { attemptDelivery } from "../notify/webhook-job.js";
import { testData } from "../notify/webhook-payload.js";
import { checkWebhookUrl, type UrlRefusal } from "../notify/webhook-url.js";
import {
	createWebhook,
	deleteWebhook,
	describeWebhook,
	findWebhook,
	LOST_URL,
	listWebhooks,
	revealWebhookSecret,
	rotateWebhookSecret,
	updateWebhook,
	type WebhookRow,
} from "../notify/webhooks.js";
import { hubName, readDeliverySettings } from "../settings.js";

const tags = ["Webhooks"];
const projectParams = z.object({ id: z.coerce.number().int().positive() });
const params = projectParams.extend({ wid: z.coerce.number().int().positive() });
const deliveryParams = params.extend({ did: z.coerce.number().int().positive() });
const base = "/api/v1/projects/{id}/webhooks";

const json = <T extends z.ZodType>(schema: T, description: string) => ({
	description,
	content: { "application/json": { schema } },
});
const body = <T extends z.ZodType>(schema: T) => ({
	body: { content: { "application/json": { schema } }, required: true },
});
const detail = json(webhookDetailSchema, "The webhook, its URL only for `notifications: write`");
const secretAnswer = json(webhookSecretSchema, "The webhook's signing secret");
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const invalid = errorResponse("Invalid request (`hub_invalid_request`)");
const hidden = errorResponse(
	"No such project or webhook, or the caller holds no right on the project (`hub_not_found`)",
);
const forbidden = errorResponse(
	"The caller sees the project without `reports: read` or without this level of `notifications` (`hub_forbidden`), or the write is not from the hub's pages",
);
const badUrl = errorResponse(
	"Not an https URL, a host resolving to a private address, or a host that does not resolve (`hub_webhook_url_invalid`), or an invalid body (`hub_invalid_request`)",
);

const listRoute = createRoute({
	method: "get",
	path: base,
	tags,
	summary: "The project's webhooks, never their URL or secret (notifications: read and reports: read)",
	middleware: [requireSignedIn] as const,
	request: { params: projectParams },
	responses: {
		200: json(z.object({ webhooks: z.array(webhookSchema) }), "The webhooks, oldest first"),
		400: invalid,
		401: signedOut,
		403: forbidden,
		404: hidden,
	},
});

const createWebhookRoute = createRoute({
	method: "post",
	path: base,
	tags,
	summary: "Add a webhook (notifications: write and reports: read)",
	description:
		"The URL must be https and every address its host resolves to public. The answer shows the signing secret once; it signs the generic format (`X-FixThisPlz-Signature: sha256=<HMAC>`).",
	middleware: [requireSignedIn] as const,
	request: {
		params: projectParams,
		...body(
			newWebhookSchema.meta({
				example: { url: "https://hooks.slack.com/services/T0/B1/abc", format: "slack", events: ["report.created"] },
			}),
		),
	},
	responses: {
		201: json(z.object({ webhook: webhookDetailSchema, secret: z.string() }), "The webhook and its secret"),
		400: badUrl,
		401: signedOut,
		403: forbidden,
		404: hidden,
		409: errorResponse("The project has the most webhooks the hub allows (`hub_webhook_limit`)"),
	},
});

const getRoute = createRoute({
	method: "get",
	path: `${base}/{wid}`,
	tags,
	summary: "One webhook (notifications: read and reports: read; its URL with notifications: write)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: { 200: detail, 400: invalid, 401: signedOut, 403: forbidden, 404: hidden },
});

const patchRoute = createRoute({
	method: "patch",
	path: `${base}/{wid}`,
	tags,
	summary: "Change a webhook's URL, format, events or whether it is enabled (notifications: write and reports: read)",
	middleware: [requireSignedIn] as const,
	request: { params, ...body(webhookPatchSchema.meta({ example: { enabled: false } })) },
	responses: { 200: detail, 400: badUrl, 401: signedOut, 403: forbidden, 404: hidden },
});

const deleteRoute = createRoute({
	method: "delete",
	path: `${base}/{wid}`,
	tags,
	summary: "Delete a webhook and its delivery log (notifications: write and reports: read)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: { 204: { description: "Deleted" }, 400: invalid, 401: signedOut, 403: forbidden, 404: hidden },
});

const testRoute = createRoute({
	method: "post",
	path: `${base}/{wid}/test`,
	tags,
	summary: "Send a `test` event at once and answer what came back (notifications: write and reports: read)",
	description: "Logged as a delivery of the event `test`; a failure is answered `200 { ok: false }` with its error.",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: json(webhookTestResultSchema, "The receiver's status, or why nothing was received"),
		400: invalid,
		401: signedOut,
		403: forbidden,
		404: hidden,
	},
});

const revealRoute = createRoute({
	method: "get",
	path: `${base}/{wid}/secret`,
	tags,
	summary: "Reveal the signing secret (notifications: write and reports: read)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: { 200: secretAnswer, 400: invalid, 401: signedOut, 403: forbidden, 404: hidden },
});

const rotateRoute = createRoute({
	method: "post",
	path: `${base}/{wid}/secret`,
	tags,
	summary: "Replace the signing secret, answering the new one (notifications: write and reports: read)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: { 200: secretAnswer, 400: invalid, 401: signedOut, 403: forbidden, 404: hidden },
});

const deliveriesRoute = createRoute({
	method: "get",
	path: `${base}/{wid}/deliveries`,
	tags,
	summary: "The webhook's delivery log, newest first, 50 a page (notifications: read and reports: read)",
	middleware: [requireSignedIn] as const,
	request: {
		params,
		query: z.object({
			cursor: z
				.string()
				.regex(/^[1-9]\d{0,15}$/)
				.optional()
				.describe("The `next` of the previous page"),
		}),
	},
	responses: {
		200: json(
			z.object({ deliveries: z.array(deliverySchema), next: z.string().nullable() }),
			"A page of deliveries, and the cursor of the next one (null on the last)",
		),
		400: invalid,
		401: signedOut,
		403: forbidden,
		404: hidden,
	},
});

const redeliverRoute = createRoute({
	method: "post",
	path: `${base}/{wid}/deliveries/{did}/redeliver`,
	tags,
	summary:
		"Send a finished delivery again: same event id, new timestamp and signature (notifications: write and reports: read)",
	middleware: [requireSignedIn] as const,
	request: { params: deliveryParams },
	responses: {
		202: json(z.object({ delivery: deliverySchema }), "The new delivery, queued"),
		400: invalid,
		401: signedOut,
		403: forbidden,
		404: errorResponse("No such project, webhook or delivery of this webhook (`hub_not_found`)"),
		409: errorResponse("The delivery is still pending or retrying (`hub_delivery_pending`)"),
	},
});

// Webhooks send the project's reports out, so every route also needs the right to read them.
const notificationsRead: ProjectAllowed = (actor, id) =>
	can(actor, id, "reports", "read") && can(actor, id, "notifications", "read");
const notificationsWrite: ProjectAllowed = (actor, id) =>
	can(actor, id, "reports", "read") && can(actor, id, "notifications", "write");

const REASONS: Record<UrlRefusal, string> = {
	scheme: "Give an https URL, without a user or password.",
	private: "The URL's host has a private, loopback or reserved address; webhooks go to public addresses only.",
	unresolvable: "The URL's host does not resolve; check its name.",
};

/**
 * A project's webhooks and their delivery log (spec §7.2, §10.3): `notifications: read` to see them, `write` to
 * change, test, reveal or rotate the secret and redeliver, and `reports: read` for all of it. A project the caller holds
 * no right on, a webhook of another project and a delivery of another webhook answer 404; a project seen without these
 * rights 403.
 */
export function webhookRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, config, resolve, queue, webhookCrypto: crypto } = deps;
	const allowLocal = config.allowLocalWebhooks;
	const refuse = (c: Context, refusal: "hidden" | "forbidden") =>
		refuseProject(c, refusal, "Webhooks need the rights to read this project's reports and its notifications.");
	const noSuchWebhook = (c: Context) => fail(c, hubErrors.notFound, "No such webhook in this project.");
	const badUrl = (c: Context, reason: UrlRefusal) => fail(c, hubErrors.webhookUrlInvalid, REASONS[reason]);

	// The webhook and whether the caller writes the project's notifications, or why the caller may not see it.
	function openWebhook(signedIn: SignedIn, id: number, wid: number, allowed: ProjectAllowed) {
		const opened = openProjectFor(db, signedIn, id, allowed);
		if (opened.refusal) return opened;
		const row = findWebhook(db, id, wid);
		if (!row) return { refusal: "unknown" as const };
		return { row, project: opened.row, writes: notificationsWrite(opened.actor, id) };
	}
	const describe = (row: WebhookRow, writes: boolean) => describeWebhook(db, crypto, row, writes);
	// Records an action on a webhook, named by its URL hint, never its URL.
	const audit = (
		signedIn: SignedIn,
		row: WebhookRow,
		action:
			| "webhook.created"
			| "webhook.changed"
			| "webhook.deleted"
			| "webhook.secret_revealed"
			| "webhook.secret_rotated",
		data: Record<string, string[]> = {},
	) =>
		recordAudit(db, {
			actor: signedIn.user.id,
			action,
			projectId: row.projectId,
			target: { kind: "webhook", id: row.id },
			data: { urlHint: row.urlHint, ...data },
		});

	app.openapi(listRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProjectFor(db, c.var.signedIn, id, notificationsRead);
		if (opened.refusal) return refuse(c, opened.refusal);
		return c.json({ webhooks: listWebhooks(db, id) }, 200);
	});

	app.openapi(createWebhookRoute, async (c) => {
		const { id } = c.req.valid("param");
		const opened = openProjectFor(db, c.var.signedIn, id, notificationsWrite);
		if (opened.refusal) return refuse(c, opened.refusal);
		const input = c.req.valid("json");
		const checked = await checkWebhookUrl(input.url, { resolve, allowLocal });
		if ("reason" in checked) return badUrl(c, checked.reason);
		const created = db.transaction(() => {
			const answer = createWebhook(db, crypto, id, { ...input, url: checked.url });
			if (answer !== "limit") audit(c.var.signedIn, answer.row, "webhook.created");
			return answer;
		});
		if (created === "limit") {
			const { maxWebhooksPerProject } = readDeliverySettings(db);
			return fail(c, hubErrors.webhookLimit, `A project has at most ${maxWebhooksPerProject} webhooks.`);
		}
		return c.json({ webhook: describe(created.row, true), secret: created.secret }, 201);
	});

	app.openapi(getRoute, (c) => {
		const { id, wid } = c.req.valid("param");
		const opened = openWebhook(c.var.signedIn, id, wid, notificationsRead);
		if (opened.refusal === "unknown") return noSuchWebhook(c);
		if (opened.refusal) return refuse(c, opened.refusal);
		return c.json(describe(opened.row, opened.writes), 200);
	});

	app.openapi(patchRoute, async (c) => {
		const { id, wid } = c.req.valid("param");
		const opened = openWebhook(c.var.signedIn, id, wid, notificationsWrite);
		if (opened.refusal === "unknown") return noSuchWebhook(c);
		if (opened.refusal) return refuse(c, opened.refusal);
		let patch = c.req.valid("json");
		if (patch.enabled && patch.url === undefined && opened.row.urlEnc === LOST_URL)
			return fail(c, hubErrors.invalidRequest, "This webhook's URL was lost: enter it again to enable it.");
		if (patch.url !== undefined) {
			const checked = await checkWebhookUrl(patch.url, { resolve, allowLocal });
			if ("reason" in checked) return badUrl(c, checked.reason);
			patch = { ...patch, url: checked.url };
		}
		const changed = db.transaction(() => {
			const row = updateWebhook(db, crypto, opened.row, patch);
			audit(c.var.signedIn, row, "webhook.changed", { fields: Object.keys(patch) });
			return row;
		});
		return c.json(describe(changed, true), 200);
	});

	app.openapi(deleteRoute, (c) => {
		const { id, wid } = c.req.valid("param");
		const opened = openWebhook(c.var.signedIn, id, wid, notificationsWrite);
		if (opened.refusal === "unknown") return noSuchWebhook(c);
		if (opened.refusal) return refuse(c, opened.refusal);
		db.transaction(() => {
			audit(c.var.signedIn, opened.row, "webhook.deleted");
			deleteWebhook(db, opened.row);
		});
		return c.body(null, 204);
	});

	app.openapi(testRoute, async (c) => {
		const { id, wid } = c.req.valid("param");
		const opened = openWebhook(c.var.signedIn, id, wid, notificationsWrite);
		if (opened.refusal === "unknown") return noSuchWebhook(c);
		if (opened.refusal) return refuse(c, opened.refusal);
		const now = new Date();
		const project = { id, name: opened.project.name };
		const data = testData(eventId(), { name: hubName(db), url: config.url }, project);
		// Logged without a job: the answer is awaited here, so its one attempt is the last.
		const delivery = insertDelivery(db, opened.row.id, data, now);
		const outcome = await attemptDelivery({ db, config, crypto, resolve }, opened.row, delivery, {
			now,
			attempts: 1,
			timeoutMs: readDeliverySettings(db).webhookTimeoutSeconds * 1000,
			last: true,
		});
		return c.json({ ok: outcome.ok, status: outcome.status, error: outcome.ok ? null : outcome.error }, 200);
	});

	app.openapi(revealRoute, (c) => {
		const { id, wid } = c.req.valid("param");
		const opened = openWebhook(c.var.signedIn, id, wid, notificationsWrite);
		if (opened.refusal === "unknown") return noSuchWebhook(c);
		if (opened.refusal) return refuse(c, opened.refusal);
		audit(c.var.signedIn, opened.row, "webhook.secret_revealed");
		return c.json({ secret: revealWebhookSecret(crypto, opened.row) }, 200);
	});

	app.openapi(rotateRoute, (c) => {
		const { id, wid } = c.req.valid("param");
		const opened = openWebhook(c.var.signedIn, id, wid, notificationsWrite);
		if (opened.refusal === "unknown") return noSuchWebhook(c);
		if (opened.refusal) return refuse(c, opened.refusal);
		const secret = db.transaction(() => {
			audit(c.var.signedIn, opened.row, "webhook.secret_rotated");
			return rotateWebhookSecret(db, crypto, opened.row);
		});
		return c.json({ secret }, 200);
	});

	app.openapi(deliveriesRoute, (c) => {
		const { id, wid } = c.req.valid("param");
		const opened = openWebhook(c.var.signedIn, id, wid, notificationsRead);
		if (opened.refusal === "unknown") return noSuchWebhook(c);
		if (opened.refusal) return refuse(c, opened.refusal);
		const { cursor } = c.req.valid("query");
		return c.json(listDeliveries(db, wid, cursor === undefined ? undefined : Number(cursor)), 200);
	});

	app.openapi(redeliverRoute, (c) => {
		const { id, wid, did } = c.req.valid("param");
		const opened = openWebhook(c.var.signedIn, id, wid, notificationsWrite);
		if (opened.refusal === "unknown") return noSuchWebhook(c);
		if (opened.refusal) return refuse(c, opened.refusal);
		const original = findDelivery(db, wid, did);
		if (!original) return fail(c, hubErrors.notFound, "No such delivery of this webhook.");
		const sent = redeliver(db, original, new Date());
		if (sent === "pending") {
			return fail(
				c,
				hubErrors.deliveryPending,
				"This delivery is still being sent; redeliver it once it has finished.",
			);
		}
		queue.poke();
		return c.json({ delivery: describeDelivery(sent) }, 202);
	});
}
