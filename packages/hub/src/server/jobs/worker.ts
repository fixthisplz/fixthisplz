import { eq } from "drizzle-orm";
import type { DeliverySettings } from "../../shared/settings-values.js";
import type { HubDatabase } from "../db/database.js";
import { jobs } from "../db/schema/index.js";
import { describeError, type Log } from "../log.js";
import { readDeliverySettings } from "../settings.js";
import { claimJob, type Job, type JobKind, type JobPayloads } from "./queue.js";

/** How long the worker sleeps when nothing is due. */
export const IDLE_POLL_MS = 1_000;

/** How long a stop waits for the jobs in flight (spec §10.3). */
export const STOP_GRACE_MS = 10_000;

// The window of the hub-wide e-mail pace (`emailsPerMinute`).
const EMAIL_WINDOW_MS = 60_000;

/**
 * What a handler made of one attempt. `retry` tries again after the next delay (or `afterMs`, from a `Retry-After`,
 * capped at the longest delay) until the attempts run out; `fail` is dead at once; `skip` is done without sending;
 * `reschedule` runs the same job again at `at`, as a fresh one (recurring jobs, work done in batches), with `payload` when
 * given (what the batches done so far counted). Errors and reasons are fixed texts or
 * status codes: never an address, a URL, a token or a description.
 */
export type JobOutcome =
	| { status: "done" }
	| { status: "retry"; error: string; afterMs?: number }
	| { status: "fail"; error: string }
	| { status: "skip"; reason: string }
	| { status: "reschedule"; at: Date; payload?: object };

/**
 * Runs one kind of job; `finishedPayload` keeps only its non-secret fields once the job is done (a dead job keeps its
 * payload, so it can be retried); `retryRecorded` learns what the worker made of a `retry` (or a throw): the next
 * attempt's time, or null when the job is dead. `revived` and `cancelled` learn that an admin retried a dead or
 * scheduled job, or cancelled a pending one, in the Jobs view (spec §10.5).
 */
export interface JobHandler<K extends JobKind> {
	run(payload: JobPayloads[K], job: Job<K>, context: { now: Date; settings: DeliverySettings }): Promise<JobOutcome>;
	finishedPayload?(payload: JobPayloads[K]): object;
	retryRecorded?(payload: JobPayloads[K], job: Job<K>, next: Date | null): void;
	revived?(payload: JobPayloads[K], now: Date): void;
	cancelled?(payload: JobPayloads[K], now: Date): void;
}

/** The handler of each kind; a job of a kind without one is dead at once, keeping none of its payload. */
export type JobHandlers = { [K in JobKind]?: JobHandler<K> };

/** Something that runs due jobs now, rather than at its next poll: routes poke the worker after their commit. */
export interface Poke {
	poke(): void;
}

export interface Worker extends Poke {
	/** Claims due jobs up to the concurrency setting and runs them; answers how many it started, once they are done. */
	runDue(): Promise<number>;
	/** Polls for due jobs every `IDLE_POLL_MS`, and as soon as a job ends or the worker is poked. */
	start(): void;
	/** Claims nothing more, then waits for the jobs in flight, at most `STOP_GRACE_MS`. */
	stop(): Promise<void>;
}

/** The delay after failed attempt `attempts` (1 for the first), with ±10 % jitter; `undefined` when none is left. */
export function retryDelayMs(settings: DeliverySettings, attempts: number, random: () => number): number | undefined {
	const seconds = settings.retryDelaysSeconds[attempts - 1];
	if (seconds === undefined) return undefined;
	return Math.round(seconds * 1000 * (0.9 + 0.2 * random()));
}

/**
 * The queue's worker (spec §10.3), inside the server process. It reads the notification settings again before each
 * run, so a change applies without a restart. `now` and `random` are injected for the tests.
 */
export function createWorker({
	db,
	handlers,
	log,
	now,
	random,
}: {
	db: HubDatabase;
	handlers: JobHandlers;
	log: Log;
	now: () => Date;
	random: () => number;
}): Worker {
	const inFlight = new Set<Promise<void>>();
	// When each e-mail of the last minute was claimed: the pace counts every attempt, since each talks to the server.
	let emailClaims: number[] = [];
	let started = false;
	let stopping = false;
	let timer: ReturnType<typeof setInterval> | undefined;

	function claimDue(): Promise<void>[] {
		if (stopping) return [];
		const settings = readDeliverySettings(db);
		const claimed: Promise<void>[] = [];
		while (inFlight.size < settings.concurrency) {
			const at = now();
			emailClaims = emailClaims.filter((claimed) => claimed > at.getTime() - EMAIL_WINDOW_MS);
			const job = claimJob(db, at, { emailBudget: settings.emailsPerMinute - emailClaims.length });
			if (!job) break;
			if (job.kind === "email.send") emailClaims.push(at.getTime());
			const running: Promise<void> = runJob(job, settings).finally(() => {
				inFlight.delete(running);
				if (started) claimDue();
			});
			inFlight.add(running);
			claimed.push(running);
		}
		return claimed;
	}

	async function runJob(job: Job, settings: DeliverySettings): Promise<void> {
		const handler = handlers[job.kind] as JobHandler<JobKind> | undefined;
		let outcome: JobOutcome;
		if (!handler) {
			outcome = { status: "fail", error: "No handler for this kind" };
		} else {
			try {
				outcome = await handler.run(job.payload, job, { now: now(), settings });
			} catch (error) {
				log({ level: "error", message: "job threw", jobId: job.id, kind: job.kind, error: describeError(error) });
				outcome = { status: "retry", error: "Unexpected error" };
			}
		}
		recordOutcome(job, outcome, settings, handler);
	}

	function recordOutcome(
		job: Job,
		outcome: JobOutcome,
		settings: DeliverySettings,
		handler: JobHandler<JobKind> | undefined,
	): void {
		const at = now();
		// A done job keeps what its kind declares; a dead one all, so it can be retried. Without a handler, nothing tells
		// which fields are not secret, so none is kept.
		const finished = { lockedUntil: null, payload: handler?.finishedPayload?.(job.payload) ?? job.payload };
		const update = (set: Partial<typeof jobs.$inferInsert>) =>
			db.update(jobs).set(set).where(eq(jobs.id, job.id)).run();
		const dead = (error: string) => {
			log({ level: "warn", message: "job failed", jobId: job.id, kind: job.kind, attempts: job.attempts, error });
			update({ lockedUntil: null, failedAt: at, lastError: error, ...(handler ? {} : { payload: {} }) });
		};

		if (outcome.status === "done") {
			update({ ...finished, doneAt: at });
		} else if (outcome.status === "skip") {
			log({ level: "info", message: "job skipped", jobId: job.id, kind: job.kind, reason: outcome.reason });
			update({ ...finished, doneAt: at });
		} else if (outcome.status === "fail") {
			dead(outcome.error);
		} else if (outcome.status === "reschedule") {
			update({
				runAt: outcome.at,
				attempts: 0,
				lockedUntil: null,
				lastError: null,
				...(outcome.payload && { payload: outcome.payload }),
			});
		} else {
			const delay = retryDelayMs(settings, job.attempts, random);
			if (job.attempts >= settings.maxAttempts || delay === undefined) {
				dead(outcome.error);
				handler?.retryRecorded?.(job.payload, job, null);
				return;
			}
			const longest = Math.max(...settings.retryDelaysSeconds) * 1000;
			const after = outcome.afterMs === undefined ? delay : Math.min(outcome.afterMs, longest);
			const runAt = new Date(at.getTime() + after);
			update({ runAt, lockedUntil: null, lastError: outcome.error });
			handler?.retryRecorded?.(job.payload, job, runAt);
		}
	}

	return {
		async runDue() {
			const claimed = claimDue();
			await Promise.all(claimed);
			return claimed.length;
		},
		start() {
			started = true;
			timer = setInterval(claimDue, IDLE_POLL_MS);
			claimDue();
		},
		poke() {
			if (started) claimDue();
		},
		async stop() {
			stopping = true;
			clearInterval(timer);
			let grace: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<void>((resolve) => {
				grace = setTimeout(resolve, STOP_GRACE_MS);
			});
			await Promise.race([Promise.allSettled([...inFlight]), timeout]);
			clearTimeout(grace);
		},
	};
}
