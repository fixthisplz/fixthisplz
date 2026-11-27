import { eq } from "drizzle-orm";
import type {
	JobEntry,
	JobFilters,
	JobKindGroup,
	JobState,
	JobSummary,
	MaintenanceTask,
	RecurringJob,
} from "../../shared/jobs.js";
import type { HubDatabase } from "../db/database.js";
import { projects, user, webhookDeliveries, webhooks } from "../db/schema/index.js";
import type { EmailPayload } from "../notify/email-job.js";
import type { HubEvent } from "../notify/events.js";
import { readDeliverySettings } from "../settings.js";
import type { JobKind, JobPayloads } from "./queue.js";
import type { JobHandler, JobHandlers } from "./worker.js";

/** The jobs of one page of the Jobs view. */
export const JOBS_PAGE_SIZE = 50;

/** How the Jobs view sorts each kind of job. */
// Partial: the tests add kinds of their own.
const GROUP_OF: Partial<Record<JobKind, JobKindGroup>> = {
	"email.send": "email",
	"webhook.deliver": "webhook",
	"notify.fan_out": "event",
	"jobs.prune": "maintenance",
	"security.reseal": "maintenance",
	"security.seal_screenshots": "maintenance",
	"privacy.retention": "maintenance",
	"backup.run": "maintenance",
};

const TASK_OF: Partial<Record<JobKind, MaintenanceTask>> = {
	"security.reseal": "reseal",
	"security.seal_screenshots": "sealScreenshots",
	"privacy.retention": "retention",
	"backup.run": "backup",
};
const KINDS_OF = (group: JobKindGroup) =>
	(Object.keys(GROUP_OF) as JobKind[]).filter((kind) => GROUP_OF[kind] === group);

// A job's state, computed (spec §10.5): a job neither done nor dead is running while leased, retrying once it failed.
const STATE = `CASE
	WHEN failed_at IS NOT NULL THEN 'dead'
	WHEN locked_until > @now THEN 'running'
	WHEN attempts > 0 AND last_error IS NOT NULL THEN 'retrying'
	ELSE 'pending' END`;
const RECURRING = "(coalesce(dedupe_key, '') LIKE 'recurring:%' AND failed_at IS NULL)";

interface JobRow {
	id: number;
	kind: string;
	payload_json: string;
	run_at: number;
	attempts: number;
	last_error: string | null;
	created_at: number;
	failed_at: number | null;
	state: JobState;
}

type Params = Record<string, string | number>;

// The jobs not done matching `where`, newest first, with their state.
function selectJobs(db: HubDatabase, where: string[], params: Params, limit = -1): JobRow[] {
	return db.$client
		.prepare<Params, JobRow>(
			`SELECT * FROM (
				SELECT id, kind, payload_json, run_at, attempts, last_error, created_at, failed_at, dedupe_key, ${STATE} AS state
				FROM jobs WHERE done_at IS NULL
			) WHERE ${["1", ...where].join(" AND ")} ORDER BY id DESC LIMIT ${limit}`,
		)
		.all(params);
}

// The filter on kinds of a group, as SQL and its parameters.
function kindFilter(group: JobKindGroup | undefined): { where: string[]; params: Params } {
	if (!group) return { where: [], params: {} };
	const kinds = KINDS_OF(group);
	const params = Object.fromEntries(kinds.map((kind, index) => [`kind${index}`, kind]));
	return { where: [`kind IN (${kinds.map((_, index) => `@kind${index}`).join(", ")})`], params };
}

const nameOf = (db: HubDatabase, id: string) =>
	db.select({ name: user.name }).from(user).where(eq(user.id, id)).get()?.name ?? null;
const projectName = (db: HubDatabase, id: number) =>
	db.select({ name: projects.name }).from(projects).where(eq(projects.id, id)).get()?.name ?? null;

// What a job does, read now: names of people and projects as they are, never an address, URL, token or description.
function summaryOf(db: HubDatabase, kind: JobKind, payload: unknown): JobSummary {
	if (kind === "email.send") {
		const email = payload as EmailPayload;
		return { kind: "email", template: email.template, recipient: "userId" in email ? nameOf(db, email.userId) : null };
	}
	if (kind === "webhook.deliver") {
		const found = db
			.select({ format: webhooks.format, projectId: webhooks.projectId, event: webhookDeliveries.event })
			.from(webhookDeliveries)
			.innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
			.where(eq(webhookDeliveries.id, (payload as JobPayloads["webhook.deliver"]).deliveryId))
			.get();
		if (!found) return { kind: "webhook", format: null, project: null, event: null };
		return { kind: "webhook", format: found.format, project: projectName(db, found.projectId), event: found.event };
	}
	if (kind === "notify.fan_out") {
		// A dead fan-out trimmed by earlier step-5 code kept only `{ id, type }`: its project is unknown.
		const { event } = payload as { event: Pick<HubEvent, "type"> & Partial<Pick<HubEvent, "project">> };
		return { kind: "event", type: event.type, project: event.project ? projectName(db, event.project.id) : null };
	}
	return { kind: "maintenance", task: TASK_OF[kind] ?? "maintenance" };
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

function describeRow(db: HubDatabase, row: JobRow, maxAttempts: number): JobEntry {
	const kind = row.kind as JobKind;
	return {
		id: row.id,
		kind: GROUP_OF[kind] ?? "maintenance",
		state: row.state,
		summary: summaryOf(db, kind, JSON.parse(row.payload_json)),
		attempts: row.attempts,
		maxAttempts,
		lastError: row.last_error,
		nextAttemptAt: row.state === "pending" || row.state === "retrying" ? iso(row.run_at) : null,
		createdAt: new Date(row.created_at).toISOString(),
		failedAt: iso(row.failed_at),
	};
}

/** A page of the jobs not done (recurring ones apart), newest first, filtered by state and kind; `next` its cursor. */
export function listJobs(
	db: HubDatabase,
	{ state, kind, cursor }: Omit<JobFilters, "cursor"> & { cursor?: number },
	now: Date,
): { jobs: JobEntry[]; next: string | null } {
	const kinds = kindFilter(kind);
	const where = [`NOT ${RECURRING}`, ...kinds.where];
	const params: Params = { now: now.getTime(), ...kinds.params };
	if (state) {
		where.push("state = @state");
		params.state = state;
	}
	if (cursor !== undefined) {
		where.push("id < @cursor");
		params.cursor = cursor;
	}
	const rows = selectJobs(db, where, params, JOBS_PAGE_SIZE + 1);
	const page = rows.slice(0, JOBS_PAGE_SIZE);
	const { maxAttempts } = readDeliverySettings(db);
	return {
		jobs: page.map((row) => describeRow(db, row, maxAttempts)),
		next: rows.length > JOBS_PAGE_SIZE ? String(page.at(-1)?.id) : null,
	};
}

/** How many jobs are in each state (recurring ones apart), of one kind or all. */
export function countJobs(db: HubDatabase, kind: JobKindGroup | undefined, now: Date): Record<JobState, number> {
	const kinds = kindFilter(kind);
	const rows = db.$client
		.prepare<Params, { state: JobState; count: number }>(
			`SELECT ${STATE} AS state, count(*) AS count FROM jobs
			WHERE done_at IS NULL AND NOT ${RECURRING} ${kinds.where.map((clause) => `AND ${clause}`).join(" ")}
			GROUP BY 1`,
		)
		.all({ now: now.getTime(), ...kinds.params });
	const counts = { pending: 0, running: 0, retrying: 0, dead: 0 };
	for (const { state, count } of rows) counts[state] = count;
	return counts;
}

/** The recurring jobs waiting for their next run (a dead one is listed with the others instead). */
export function listRecurring(db: HubDatabase, now: Date): RecurringJob[] {
	return selectJobs(db, [RECURRING], { now: now.getTime() }).map((row) => ({
		id: row.id,
		kind: GROUP_OF[row.kind as JobKind] ?? "maintenance",
		state: row.state,
		nextRunAt: new Date(row.run_at).toISOString(),
		lastError: row.last_error,
	}));
}

function findEntry(db: HubDatabase, id: number, now: Date): JobEntry | undefined {
	const [row] = selectJobs(db, ["id = @id"], { id, now: now.getTime() });
	return row && describeRow(db, row, readDeliverySettings(db).maxAttempts);
}

// Runs one change on the job when it is still in the state it applies to, then tells its handler.
function changeJob(
	db: HubDatabase,
	handlers: JobHandlers,
	id: number,
	now: Date,
	change: (row: JobRow) => { set: string; hook: "revived" | "cancelled" } | undefined,
): JobEntry | "unknown" | "state" {
	const [row] = selectJobs(db, ["id = @id"], { id, now: now.getTime() });
	if (!row) return "unknown";
	const planned = change(row);
	if (!planned) return "state";
	let changed: number;
	try {
		changed = db.$client
			.prepare<Params>(`UPDATE jobs SET ${planned.set} WHERE id = @id AND done_at IS NULL AND ${STATE} = @state`)
			.run({ id, now: now.getTime(), state: row.state }).changes;
	} catch (error) {
		// Another job with its dedupe key is pending (a recurring job queued again): this one cannot run beside it.
		if ((error as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") return "state";
		throw error;
	}
	if (changed === 0) return "state";
	const handler = handlers[row.kind as JobKind] as JobHandler<JobKind> | undefined;
	handler?.[planned.hook]?.(JSON.parse(row.payload_json), now);
	return findEntry(db, id, now) ?? "unknown";
}

/**
 * Retry now (spec §10.5): a dead job runs at once with a fresh count of attempts, a retry scheduled has its next
 * attempt moved to now; the handler's `revived` follows (a webhook's delivery shows retrying). `"state"` when the
 * job is in neither state (or changed meanwhile), `"unknown"` when there is no such job, or it is done.
 */
export function retryJob(
	db: HubDatabase,
	handlers: JobHandlers,
	id: number,
	now: Date,
): JobEntry | "unknown" | "state" {
	return changeJob(db, handlers, id, now, (row) => {
		if (row.state === "dead") {
			return { set: "failed_at = NULL, attempts = 0, run_at = @now, locked_until = NULL", hook: "revived" };
		}
		if (row.state === "retrying") return { set: "run_at = @now", hook: "revived" };
		return undefined;
	});
}

/**
 * Cancel (spec §10.5): a pending job or one waiting for a retry, not a recurring one, becomes dead with "Cancelled", so it can still be retried;
 * the handler's `cancelled` follows (a webhook's delivery becomes skipped).
 */
export function cancelJob(
	db: HubDatabase,
	handlers: JobHandlers,
	id: number,
	now: Date,
): JobEntry | "unknown" | "state" {
	const recurring = new Set(listRecurring(db, now).map((job) => job.id));
	return changeJob(db, handlers, id, now, (row) =>
		(row.state === "pending" || row.state === "retrying") && !recurring.has(row.id)
			? { set: "failed_at = @now, last_error = 'Cancelled', locked_until = NULL", hook: "cancelled" }
			: undefined,
	);
}
