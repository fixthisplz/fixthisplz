import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import { jobEntrySchema, jobFiltersSchema, jobListSchema } from "../../shared/jobs.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv, SignedIn } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import { cancelJob, countJobs, listJobs, listRecurring, retryJob } from "../jobs/inspect.js";

const tags = ["Jobs"];
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const notAdmin = errorResponse(
	"Not an admin (`hub_forbidden`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const params = z.object({ id: z.coerce.number().int().positive() });
const oneJob = {
	description: "The job as it stands now",
	content: { "application/json": { schema: z.object({ job: jobEntrySchema }) } },
};
const unknown = errorResponse("No such job, or it is done (`hub_not_found`)");
const changed = (what: string) => errorResponse(`${what} (\`hub_job_state\`)`);

const listRoute = createRoute({
	method: "get",
	path: "/api/v1/jobs",
	tags,
	summary: "The queue as it is: counters per state, a page of jobs, the recurring jobs (admin)",
	description:
		"Jobs not done, 50 a page, newest first, each with a summary that never holds an address, a URL, a token or a description. The counters follow the kind filter.",
	middleware: [requireSignedIn] as const,
	request: { query: jobFiltersSchema },
	responses: {
		200: { description: "The queue", content: { "application/json": { schema: jobListSchema } } },
		400: errorResponse("An unknown state or kind, or a bad cursor (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
	},
});

const retryRoute = createRoute({
	method: "post",
	path: "/api/v1/jobs/{id}/retry",
	tags,
	summary: "Retry now: a dead job with a fresh count of attempts, or a retry scheduled at once (admin)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: oneJob,
		400: errorResponse("Not a job id (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
		404: unknown,
		409: changed("The job is neither dead nor scheduled for a retry, or changed meanwhile"),
	},
});

const cancelRoute = createRoute({
	method: "post",
	path: "/api/v1/jobs/{id}/cancel",
	tags,
	summary: "Cancel a pending job or a retry scheduled: it becomes dead, Cancelled, and can still be retried (admin)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: oneJob,
		400: errorResponse("Not a job id (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
		404: unknown,
		409: changed("The job is neither pending nor scheduled for a retry, is recurring, or changed meanwhile"),
	},
});

/** Settings → Jobs (spec §10.5): the queue, Retry now and Cancel, for admins. */
export function jobRoutes(app: OpenAPIHono<HubEnv>, { db, handlers, queue }: RouteDeps): void {
	const admin = (signedIn: SignedIn) => isAdmin(actorOf(db, signedIn));
	const onlyAdmins = (c: Context) => fail(c, hubErrors.forbidden, "Only an admin sees the hub's jobs.");
	const answer = (c: Context, result: ReturnType<typeof retryJob>) => {
		if (result === "unknown") return fail(c, hubErrors.notFound, "No such job waiting or dead.");
		if (result === "state") return fail(c, hubErrors.jobState, "This job changed meanwhile; reload the list.");
		queue.poke();
		return c.json({ job: result }, 200);
	};

	app.openapi(listRoute, (c) => {
		if (!admin(c.var.signedIn)) return onlyAdmins(c);
		const { state, kind, cursor } = c.req.valid("query");
		const now = new Date();
		const page = listJobs(db, { state, kind, cursor: cursor === undefined ? undefined : Number(cursor) }, now);
		return c.json({ counts: countJobs(db, kind, now), ...page, recurring: listRecurring(db, now) }, 200);
	});

	// Changes the job and records it, in one transaction.
	const audited = (signedIn: SignedIn, action: "job.retried" | "job.cancelled", change: typeof retryJob, id: number) =>
		db.transaction(() => {
			const result = change(db, handlers, id, new Date());
			if (typeof result === "object") {
				const data = { kind: result.kind };
				recordAudit(db, { actor: signedIn.user.id, action, target: { kind: "job", id }, data });
			}
			return result;
		});

	app.openapi(retryRoute, (c) =>
		admin(c.var.signedIn)
			? answer(c, audited(c.var.signedIn, "job.retried", retryJob, c.req.valid("param").id))
			: onlyAdmins(c),
	);

	app.openapi(cancelRoute, (c) =>
		admin(c.var.signedIn)
			? answer(c, audited(c.var.signedIn, "job.cancelled", cancelJob, c.req.valid("param").id))
			: onlyAdmins(c),
	);
}
