import { errorCodes, limits } from "@fixthisplz/schema";
import { getConnInfo } from "@hono/node-server/conninfo";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context, TypedResponse } from "hono";
import { publicAppearanceSchema, publicDisplaySchema, publicWidgetDisplay } from "../../shared/widget-display.js";
import type { RouteDeps } from "../app.js";
import { clientAddress } from "../http/client-address.js";
import type { HubEnv } from "../http/env.js";
import { PUBLIC } from "../http/openapi.js";
import { type Refusal, submissionLocale, submissionMessage } from "../ingest/messages.js";
import { addressBucket } from "../ingest/rate-limit.js";
import { MAX_SUBMISSION_BYTES, projectForOrigin, receiveReport } from "../ingest/receive.js";
import { describeError } from "../log.js";
import { projectMasking } from "../projects.js";

const tags = ["Public endpoint"];
const path = "/api/v1/projects/{publicKey}/reports";
const params = z.object({ publicKey: z.string().describe("The project's public key (`pk_…`)") });
const PREFLIGHT_MAX_AGE = "600";
/** How long a browser may keep the widget settings: a change in the hub reaches the sites within a minute. */
const SETTINGS_CACHE = "public, max-age=60";

/**
 * One typed answer per status, as the OpenAPI handler types expect: Hono types `c.json()` with a union status as one
 * answer, which matches none of the declared ones, so `refuse()` casts to this distributed form.
 */
type RefusalResponse<S> = S extends Refusal["error"]["status"]
	? TypedResponse<{ code: string; message: string }, S, "json">
	: never;

const errorBody = z.object({ code: z.string(), message: z.string() });
const refusal = (description: string) => ({ description, content: { "application/json": { schema: errorBody } } });
const notAllowed = refusal(
	"`Origin` is not among the project's allowed origins (`fixthisplz_not_allowed`); no CORS headers",
);
const disabled = refusal(
	"Unknown or archived key, or a replaced key past its grace (`fixthisplz_disabled`); CORS headers only for an origin the key's project allows",
);

// A plain JSON Schema, not Zod: @hono/zod-openapi would parse the body itself, before the size check.
const multipartBody = {
	type: "object" as const,
	required: ["description", "context"],
	example: {
		description: "The pay button does nothing.",
		context: JSON.stringify({
			schema_version: 1,
			widget_version: "0.1.0",
			url: "https://www.example.com/cart",
			title: "Cart",
			locale: "en-GB",
			timezone: "Europe/London",
			user_agent: "Mozilla/5.0",
			viewport: "1280x720",
			element: null,
			console: [],
			network: [],
		}),
	},
	properties: {
		description: {
			type: "string" as const,
			maxLength: limits.descriptionLength,
			description: "What the reporter wrote; trimmed, not blank",
		},
		context: { type: "string" as const, description: "JSON of the report context, valid against report.schema.json" },
		reporter_email: { type: "string" as const, format: "email", maxLength: limits.reporterEmailLength },
		website: {
			type: "string" as const,
			maxLength: 0,
			description: "Honeypot: a filled one gets a fake success, nothing is stored",
		},
		captcha_token: { type: "string" as const, description: "Ignored: the hub uses no captcha in V1" },
		screenshot: {
			type: "string" as const,
			format: "binary",
			description: "A JPEG of at most 5 MiB and 40 million pixels",
		},
	},
};

const submitRoute = createRoute({
	method: "post",
	...PUBLIC,
	path,
	tags,
	summary: "Send a report (submission protocol v1)",
	description: `What the widget's \`endpoint\` option points at. \`multipart/form-data\` of at most ${MAX_SUBMISSION_BYTES} bytes, from one of the project's allowed origins (CORS without credentials, no cookie read). 10 reports a minute per client address and 100 stored an hour per project. Messages are in English or French from \`Accept-Language\`; a 422's is shown to the reporter.`,
	request: { params, body: { content: { "multipart/form-data": { schema: multipartBody } }, required: true } },
	responses: {
		201: {
			description: 'Stored, or dropped by the honeypot (`{ id: 0, number: "" }`)',
			content: { "application/json": { schema: z.object({ id: z.number().int(), number: z.string() }) } },
		},
		403: notAllowed,
		404: disabled,
		413: refusal("The request or the screenshot is too large (`fixthisplz_too_large`)"),
		422: refusal(
			"A field is invalid (`fixthisplz_invalid`, `fixthisplz_invalid_context`, `fixthisplz_bad_type`), in the reporter's language",
		),
		429: refusal("Too many reports from this address or for this project (`fixthisplz_rate_limited`)"),
		500: refusal(
			"The screenshot or the report could not be stored (`fixthisplz_store_failed`, `fixthisplz_save_failed`)",
		),
	},
});

const preflightRoute = createRoute({
	method: "options",
	...PUBLIC,
	path,
	tags,
	summary: "CORS preflight of the public endpoint",
	request: { params },
	responses: {
		204: { description: "`POST` allowed from this origin, without credentials" },
		403: notAllowed,
		404: disabled,
	},
});

const settingsRoute = createRoute({
	method: "get",
	...PUBLIC,
	path: "/api/v1/projects/{publicKey}/widget-settings",
	tags,
	summary: "Read the project's widget settings (masking, display and appearance)",
	description:
		"What the widget's `settingsUrl` option points at; it falls back to its own options when it cannot read it. `display` and `appearance` hold only the values that differ from the defaults, and are left out when none does. A simple `GET` from one of the project's allowed origins (CORS without credentials, no cookie read, no preflight; a same-origin page, which sends no `Origin`, counts as the hub's own origin by `Sec-Fetch-Site: same-origin`), cached a minute (`Cache-Control: public, max-age=60`); refusals are `no-store`. 60 requests a minute per client address.",
	request: { params },
	responses: {
		200: {
			description: "The project's widget settings (`WidgetSettings` of report.schema.json)",
			content: {
				"application/json": {
					schema: z.object({
						masking: z.object({ enabled: z.boolean(), keys: z.array(z.string()) }),
						display: publicDisplaySchema.optional(),
						appearance: publicAppearanceSchema.optional(),
					}),
				},
			},
		},
		403: notAllowed,
		404: disabled,
		429: refusal("Too many requests from this address (`fixthisplz_rate_limited`)"),
	},
});

/**
 * The public endpoint the widget sends reports to (spec §7.1), and the widget settings it reads. Registered before the `/api/v1` session and write-guard
 * middleware, which never run for it: it reads no cookie and checks `Origin` against the project's own list.
 */
export function publicReportRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, config, log } = deps;
	const receiveDeps = {
		db,
		dataDir: config.dataDir,
		reporterEmail: deps.reporterEmail,
		screenshotSealer: deps.screenshotSealer,
		limits: deps.reportLimits,
		log,
	};

	const refuse = <E extends Refusal["error"]>(c: Context, { error, message }: Refusal<E>) =>
		c.json(
			{ code: error.code, message: submissionMessage(message, submissionLocale(c.req.header("accept-language"))) },
			error.status,
		) as unknown as RefusalResponse<E["status"]>;
	// The answer depends on `Origin`, so caches must keep one per origin.
	const allowOrigin = (c: Context, origin: string) => {
		c.header("access-control-allow-origin", origin);
		c.header("vary", "Origin");
	};

	const addressOf = (c: Context) =>
		clientAddress({
			forwardedFor: c.req.header("x-forwarded-for"),
			socketAddress: getConnInfo(c).remote.address ?? "unknown",
			trustProxy: config.trustProxy,
		});

	app.openapi(submitRoute, async (c) => {
		c.header("vary", "Origin");
		try {
			const allowed = projectForOrigin(db, c.req.valid("param").publicKey, c.req.header("origin"));
			if (allowed.origin !== undefined) allowOrigin(c, allowed.origin);
			if ("refusal" in allowed) return refuse(c, allowed.refusal);
			const outcome = await receiveReport(receiveDeps, allowed.project, {
				address: addressOf(c),
				contentType: c.req.header("content-type"),
				contentLength: c.req.header("content-length"),
				body: c.req.raw.body,
			});
			if ("refusal" in outcome) return refuse(c, outcome.refusal);
			// Its `report.created` event is queued: the worker runs it now rather than at its next poll.
			deps.queue.poke();
			return c.json(outcome.success, 201);
		} catch (error) {
			log({ level: "error", message: "report not stored", error: describeError(error) });
			return refuse(c, { error: errorCodes.saveFailed, message: "saveFailed" });
		}
	});

	app.openapi(settingsRoute, (c) => {
		c.header("vary", "Origin");
		c.header("cache-control", "no-store");
		// A browser sends no Origin on a same-origin GET (a site served beside its hub): the page is then on the hub's origin.
		const origin =
			c.req.header("origin") ??
			(c.req.header("sec-fetch-site") === "same-origin" ? new URL(config.url).origin : undefined);
		const allowed = projectForOrigin(db, c.req.valid("param").publicKey, origin);
		if (allowed.origin !== undefined) allowOrigin(c, allowed.origin);
		if ("refusal" in allowed) return refuse(c, allowed.refusal);
		if (!deps.reportLimits.settingsPerAddress.take(addressBucket(addressOf(c))))
			return refuse(c, { error: errorCodes.rateLimited, message: "rateLimited" });
		c.header("cache-control", SETTINGS_CACHE);
		const { project } = allowed;
		return c.json({ masking: projectMasking(project), ...publicWidgetDisplay(project.widgetDisplay) }, 200);
	});

	app.openapi(preflightRoute, (c) => {
		c.header("vary", "Origin");
		const allowed = projectForOrigin(db, c.req.valid("param").publicKey, c.req.header("origin"));
		if ("refusal" in allowed) return refuse(c, allowed.refusal);
		allowOrigin(c, allowed.origin);
		c.header("access-control-allow-methods", "POST");
		c.header("access-control-max-age", PREFLIGHT_MAX_AGE);
		return c.body(null, 204);
	});
}
