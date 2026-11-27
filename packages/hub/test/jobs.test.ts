import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HubDatabase } from "../src/server/db/database.js";
import { openDatabase } from "../src/server/db/database.js";
import { jobs } from "../src/server/db/schema/index.js";
import { claimJob, enqueue, JOB_LEASE_MS } from "../src/server/jobs/queue.js";
import {
	ensureRecurring,
	nextMaintenance,
	recurringHandlers,
	rescheduleMaintenance,
} from "../src/server/jobs/recurring.js";
import {
	createWorker,
	type JobHandlers,
	type JobOutcome,
	retryDelayMs,
	STOP_GRACE_MS,
} from "../src/server/jobs/worker.js";
import type { LogEntry } from "../src/server/log.js";
import { changeDeliverySettings, readDeliverySettings } from "../src/server/settings.js";
import { migrationsFolder, runJobs, testApp, testClock, testDatabase } from "./helpers.js";

declare module "../src/server/jobs/queue.js" {
	interface JobPayloads {
		/** A job of the tests only: its handler answers what the test decides. */
		"test.work": { secret: string };
	}
}

const SECRET = "s3cr3t-payload-value";
const MINUTE = 60_000;

/** An e-mail budget left: these tests queue no e-mail. */
const OPEN = { emailBudget: 1 };

/** A worker on its own clock whose `test.work` handler answers the outcomes given, one per attempt. */
function queueWith(outcomes: (JobOutcome | Promise<JobOutcome>)[], db: HubDatabase = testDatabase().db) {
	const clock = testClock();
	const logs: LogEntry[] = [];
	const calls: number[] = [];
	const handlers: JobHandlers = {
		"test.work": {
			run: async (_payload, job) => {
				calls.push(job.attempts);
				return (await outcomes.shift()) ?? { status: "done" };
			},
		},
	};
	const worker = createWorker({ db, handlers, log: (entry) => logs.push(entry), now: clock.now, random: () => 0.5 });
	const add = (dedupeKey?: string) =>
		db.transaction((tx) => enqueue(tx, { kind: "test.work", payload: { secret: SECRET }, dedupeKey }));
	const rows = () => db.select().from(jobs).orderBy(jobs.id).all();
	const drain = (advanceMs?: number) => runJobs({ worker, clock }, { advanceMs });
	return { db, clock, logs, calls, worker, add, rows, drain };
}

const retry = (error = "Answer 503"): JobOutcome => ({ status: "retry", error });

afterEach(() => {
	vi.useRealTimers();
});

describe("claimJob()", () => {
	it("claims a due job once, with a lease, and again once the lease has ended", () => {
		const { db, add, clock } = queueWith([]);
		add();
		const now = clock.now();

		const first = claimJob(db, now, OPEN);
		expect(first).toMatchObject({ kind: "test.work", attempts: 1, payload: { secret: SECRET } });
		expect(claimJob(db, now, OPEN)).toBeUndefined();
		expect(claimJob(db, new Date(now.getTime() + JOB_LEASE_MS - 1), OPEN)).toBeUndefined();
		expect(claimJob(db, new Date(now.getTime() + JOB_LEASE_MS), OPEN)).toMatchObject({ id: first?.id, attempts: 2 });
	});

	it("leaves a job alone until its time", () => {
		const { db, clock } = queueWith([]);
		const later = new Date(clock.now().getTime() + MINUTE);
		db.transaction((tx) => enqueue(tx, { kind: "test.work", payload: { secret: SECRET }, runAt: later }));

		expect(claimJob(db, clock.now(), OPEN)).toBeUndefined();
		expect(claimJob(db, later, OPEN)).toBeDefined();
	});

	it("passes over e-mails, but not other jobs, once the e-mail budget is spent", () => {
		const { db, add, clock } = queueWith([]);
		db.transaction((tx) => enqueue(tx, { kind: "email.send", payload: { template: "passwordChanged", userId: "u1" } }));
		add();

		expect(claimJob(db, clock.now(), { emailBudget: 0 })).toMatchObject({ kind: "test.work" });
		expect(claimJob(db, clock.now(), { emailBudget: 0 })).toBeUndefined();
		expect(claimJob(db, clock.now(), { emailBudget: 1 })).toMatchObject({ kind: "email.send", attempts: 1 });
	});
});

describe("enqueue()", () => {
	it("ignores a job whose dedupe key is still pending, and allows it again once that one is done", async () => {
		const { add, rows, drain } = queueWith([]);
		add("one");
		add("one");
		expect(rows()).toHaveLength(1);

		await drain();
		add("one");
		expect(rows()).toHaveLength(2);
	});

	it("is undone with the transaction that queued it", () => {
		const { db, rows } = queueWith([]);

		expect(() =>
			db.transaction((tx) => {
				enqueue(tx, { kind: "test.work", payload: { secret: SECRET } });
				throw new Error("refused");
			}),
		).toThrow("refused");
		expect(rows()).toEqual([]);
	});
});

describe("retryDelayMs()", () => {
	const settings = { ...readDeliverySettings(testDatabase().db) };

	it("follows the delays after each failed attempt, with ±10 % jitter", () => {
		expect(retryDelayMs(settings, 1, () => 0.5)).toBe(60_000);
		expect(retryDelayMs(settings, 5, () => 0.5)).toBe(43_200_000);
		expect(retryDelayMs(settings, 1, () => 0)).toBe(54_000);
		expect(retryDelayMs(settings, 1, () => 1)).toBe(66_000);
	});
});

describe("the worker", () => {
	it("retries on the current delays, then marks the job dead after the attempts", async () => {
		const { add, rows, drain, calls, db } = queueWith([retry(), retry(), retry()]);
		changeDeliverySettings(db, { maxAttempts: 3, retryDelaysSeconds: [60, 300] });
		add();

		await drain();
		expect(rows()[0]).toMatchObject({ attempts: 1, lastError: "Answer 503", doneAt: null, failedAt: null });
		await drain(59_999);
		expect(calls).toEqual([1]);
		await drain(1);
		expect(calls).toEqual([1, 2]);
		await drain(299_999);
		expect(calls).toEqual([1, 2]);
		await drain(1);

		expect(calls).toEqual([1, 2, 3]);
		expect(rows()[0]).toMatchObject({ attempts: 3, failedAt: expect.any(Date), doneAt: null, lockedUntil: null });
	});

	it("ends a pending job at its next failure when the attempts are lowered, and gives more tries when raised", async () => {
		const lowered = queueWith([retry(), retry()]);
		lowered.add();
		await lowered.drain();
		changeDeliverySettings(lowered.db, { maxAttempts: 2, retryDelaysSeconds: [60] });
		await lowered.drain(MINUTE);
		expect(lowered.rows()[0]).toMatchObject({ attempts: 2, failedAt: expect.any(Date) });

		const raised = queueWith([retry(), retry()]);
		changeDeliverySettings(raised.db, { maxAttempts: 2, retryDelaysSeconds: [60] });
		raised.add();
		await raised.drain();
		changeDeliverySettings(raised.db, { maxAttempts: 3, retryDelaysSeconds: [60, 60] });
		await raised.drain(MINUTE);
		expect(raised.rows()[0]).toMatchObject({ attempts: 2, failedAt: null });
		await raised.drain(MINUTE);
		expect(raised.rows()[0]).toMatchObject({ attempts: 3, doneAt: expect.any(Date) });
	});

	it("marks a permanent failure dead at once, and a skip done with its reason logged", async () => {
		const { add, rows, drain, logs } = queueWith([
			{ status: "fail", error: "Answer 410" },
			{ status: "skip", reason: "no longer assigned" },
		]);
		add();
		add();

		await drain();

		expect(rows()).toMatchObject([
			{ attempts: 1, failedAt: expect.any(Date), doneAt: null, lastError: "Answer 410" },
			{ attempts: 1, doneAt: expect.any(Date), failedAt: null },
		]);
		expect(logs).toContainEqual(expect.objectContaining({ message: "job skipped", reason: "no longer assigned" }));
	});

	it("follows Retry-After, capped at the longest delay", async () => {
		const { add, rows, drain, clock } = queueWith([
			{ status: "retry", error: "Answer 429", afterMs: 5_000 },
			{ status: "retry", error: "Answer 429", afterMs: 999_999_999 },
		]);
		add();

		await drain();
		expect(rows()[0]?.runAt.getTime()).toBe(clock.now().getTime() + 5_000);
		await drain(5_000);
		expect(rows()[0]?.runAt.getTime()).toBe(clock.now().getTime() + 43_200_000);
	});

	it("runs as many jobs at once as the concurrency setting, read again at each run", async () => {
		const releases: ((outcome: JobOutcome) => void)[] = [];
		const held = Array.from({ length: 5 }, () => new Promise<JobOutcome>((resolve) => releases.push(resolve)));
		const { add, worker, db, calls } = queueWith(held);
		changeDeliverySettings(db, { concurrency: 2 });
		for (let index = 0; index < 5; index++) add();

		const firstRun = worker.runDue();
		await vi.waitFor(() => expect(calls).toHaveLength(2));
		expect(await worker.runDue()).toBe(0);

		changeDeliverySettings(db, { concurrency: 3 });
		const secondRun = worker.runDue();
		await vi.waitFor(() => expect(calls).toHaveLength(3));
		expect(await Promise.race([secondRun.then(() => "ended"), Promise.resolve("running")])).toBe("running");
		for (const release of releases) release({ status: "done" });
		expect(await Promise.all([firstRun, secondRun])).toEqual([2, 1]);
	});

	it("never writes payload values in last_error nor in its log", async () => {
		const { add, rows, drain, logs } = queueWith([retry("Answer 500"), { status: "skip", reason: "gone" }]);
		add();

		await drain();
		await drain(MINUTE);

		expect(JSON.stringify(rows())).toContain(SECRET);
		expect(rows()[0]?.lastError).not.toContain(SECRET);
		expect(JSON.stringify(logs)).not.toContain(SECRET);
	});

	it("keeps only what the kind declares once a job is finished", async () => {
		const { db } = testDatabase();
		const clock = testClock();
		const worker = createWorker({
			db,
			handlers: { "test.work": { run: async () => ({ status: "done" }), finishedPayload: () => ({ secret: "" }) } },
			log: () => {},
			now: clock.now,
			random: () => 0.5,
		});
		db.transaction((tx) => enqueue(tx, { kind: "test.work", payload: { secret: SECRET } }));

		await runJobs({ worker, clock });

		expect(db.select().from(jobs).get()?.payload).toEqual({ secret: "" });
	});

	it("tells the handler when each retry runs, and null once the job is dead, a throw included", async () => {
		const { db } = testDatabase();
		const clock = testClock();
		const told: (number | null)[] = [];
		let attempt = 0;
		const worker = createWorker({
			db,
			handlers: {
				"test.work": {
					run: async () => {
						attempt += 1;
						if (attempt === 2) throw new Error("boom");
						return retry();
					},
					retryRecorded: (_payload, _job, next) => told.push(next && next.getTime() - clock.now().getTime()),
				},
			},
			log: () => {},
			now: clock.now,
			random: () => 0.5,
		});
		changeDeliverySettings(db, { maxAttempts: 3, retryDelaysSeconds: [60, 300] });
		db.transaction((tx) => enqueue(tx, { kind: "test.work", payload: { secret: SECRET } }));

		await runJobs({ worker, clock });
		await runJobs({ worker, clock }, { advanceMs: MINUTE });
		await runJobs({ worker, clock }, { advanceMs: 5 * MINUTE });

		expect(told).toEqual([MINUTE, 5 * MINUTE, null]);
	});

	it("marks a job dead, keeping none of its payload, when it has no handler, and retries one whose handler throws", async () => {
		const bug = Promise.reject(new Error("bug"));
		bug.catch(() => {});
		const { db, rows, drain } = queueWith([bug]);
		db.transaction((tx) => enqueue(tx, { kind: "webhook.deliver", payload: { deliveryId: 7 } }));
		db.transaction((tx) => enqueue(tx, { kind: "test.work", payload: { secret: SECRET } }));

		await drain();

		expect(rows()).toMatchObject([
			{ kind: "webhook.deliver", failedAt: expect.any(Date), lastError: "No handler for this kind" },
			{ kind: "test.work", failedAt: null, lastError: "Unexpected error" },
		]);
		expect(rows()[0]?.payload).toEqual({});
	});

	it("picks the queue up again after the hub restarts", async () => {
		const { dataDir, db } = testDatabase();
		db.transaction((tx) => enqueue(tx, { kind: "test.work", payload: { secret: SECRET } }));
		db.$client.close();

		const reopened = openDatabase(dataDir, migrationsFolder);
		try {
			const { rows, drain, calls } = queueWith([], reopened);
			await drain();
			expect(calls).toEqual([1]);
			expect(rows()[0]?.doneAt).toBeInstanceOf(Date);
		} finally {
			reopened.$client.close();
		}
	});

	it("on stop, claims nothing more and waits for the jobs in flight", async () => {
		let release: (outcome: JobOutcome) => void = () => {};
		const { add, worker, rows, calls, db } = queueWith([new Promise((resolve) => (release = resolve))]);
		add();
		add();
		changeDeliverySettings(db, { concurrency: 1 });

		worker.start();
		await vi.waitFor(() => expect(calls).toEqual([1]));
		const stopped = worker.stop();
		release({ status: "done" });
		await stopped;

		expect(calls).toEqual([1]);
		expect(rows().map((row) => row.doneAt !== null)).toEqual([true, false]);
		expect(await worker.runDue()).toBe(0);
	});

	it("gives up waiting after the grace", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
		const { add, worker, calls } = queueWith([new Promise(() => {})]);
		add();
		worker.start();
		await vi.waitFor(() => expect(calls).toEqual([1]));

		let done = false;
		const stopped = worker.stop().then(() => {
			done = true;
		});
		await vi.advanceTimersByTimeAsync(STOP_GRACE_MS - 1);
		expect(done).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		await stopped;
		expect(done).toBe(true);
	});

	it("claims new work at once when poked, without waiting for the idle poll", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
		const { add, worker, calls } = queueWith([]);
		worker.start();
		add();
		worker.poke();
		await vi.waitFor(() => expect(calls).toEqual([1]));
		await worker.stop();
	});
});

describe("jobs.prune", () => {
	function pruneQueue() {
		const { db, dataDir } = testDatabase();
		const clock = testClock(Date.UTC(2026, 10, 26, 12));
		const worker = createWorker({
			db,
			handlers: recurringHandlers({ db, dataDir, log: () => {} }),
			log: () => {},
			now: clock.now,
			random: () => 0.5,
		});
		const old = (days: number, finished: "doneAt" | "failedAt") =>
			db
				.insert(jobs)
				.values({
					kind: "test.work",
					payload: {},
					runAt: clock.now(),
					createdAt: clock.now(),
					[finished]: new Date(clock.now().getTime() - days * 86_400_000),
				})
				.run();
		const kinds = () =>
			db.select({ kind: jobs.kind, runAt: jobs.runAt, doneAt: jobs.doneAt }).from(jobs).orderBy(jobs.id).all();
		return { db, clock, worker, old, kinds };
	}

	it("runs at the next maintenance hour, UTC", () => {
		const at = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 10, day, hour, minute));
		expect(nextMaintenance(at(26, 2, 59), 3)).toEqual(at(26, 3));
		expect(nextMaintenance(at(26, 3), 3)).toEqual(at(27, 3));
		expect(nextMaintenance(at(26, 3, 1), 3)).toEqual(at(27, 3));
		expect(nextMaintenance(at(26, 23, 30), 0)).toEqual(at(27, 0));
		expect(nextMaintenance(at(26, 0), 23)).toEqual(at(26, 23));
		expect(nextMaintenance(at(26, 23), 23)).toEqual(at(27, 23));
	});

	it("follows a change of the hour, unless it is running", () => {
		const { db, clock, kinds } = pruneQueue();
		ensureRecurring(db, clock.now());
		changeDeliverySettings(db, { maintenanceHourUtc: 22 });

		rescheduleMaintenance(db, clock.now());
		expect(kinds().at(-1)).toMatchObject({ kind: "jobs.prune", runAt: new Date(Date.UTC(2026, 10, 26, 22)) });

		db.update(jobs)
			.set({ lockedUntil: new Date(clock.now().getTime() + 60_000) })
			.where(eq(jobs.kind, "jobs.prune"))
			.run();
		changeDeliverySettings(db, { maintenanceHourUtc: 5 });
		rescheduleMaintenance(db, clock.now());
		expect(kinds().at(-1)).toMatchObject({ runAt: new Date(Date.UTC(2026, 10, 26, 22)) });
	});

	it("is queued at the hour set, and runs again at it", async () => {
		const { db, clock, worker, kinds } = pruneQueue();
		changeDeliverySettings(db, { maintenanceHourUtc: 6 });
		ensureRecurring(db, clock.now());
		expect(kinds().at(-1)).toMatchObject({ runAt: new Date(Date.UTC(2026, 10, 27, 6)) });

		await runJobs({ worker, clock }, { advanceMs: 19 * 3_600_000 });

		expect(kinds().at(-1)).toMatchObject({ kind: "jobs.prune", runAt: new Date(Date.UTC(2026, 10, 28, 6)) });
	});

	it("is queued once, however often the hub starts", () => {
		const { db, clock, kinds } = pruneQueue();

		ensureRecurring(db, clock.now());
		ensureRecurring(db, clock.now());

		expect(kinds()).toEqual([{ kind: "jobs.prune", runAt: new Date(Date.UTC(2026, 10, 27, 3)), doneAt: null }]);
	});

	it("deletes the jobs finished longer ago than the retention, then reschedules itself once", async () => {
		const { db, clock, worker, old, kinds } = pruneQueue();
		old(31, "doneAt");
		old(31, "failedAt");
		old(29, "doneAt");
		ensureRecurring(db, clock.now());

		await runJobs({ worker, clock }, { advanceMs: 15 * 3_600_000 });

		expect(kinds()).toEqual([
			{ kind: "test.work", runAt: expect.any(Date), doneAt: expect.any(Date) },
			{ kind: "jobs.prune", runAt: new Date(Date.UTC(2026, 10, 28, 3)), doneAt: null },
		]);
	});

	it("keeps every finished job when the retention is forever", async () => {
		const { db, clock, worker, old, kinds } = pruneQueue();
		changeDeliverySettings(db, { jobsRetentionDays: null });
		old(400, "doneAt");
		ensureRecurring(db, clock.now());

		await runJobs({ worker, clock }, { advanceMs: 15 * 3_600_000 });

		expect(kinds()).toHaveLength(2);
	});
});

describe("testApp()", () => {
	it("runs its hub's jobs on its own clock", async () => {
		const hub = testApp();
		hub.db.transaction((tx) => enqueue(tx, { kind: "jobs.prune", payload: {} }));

		await runJobs(hub);

		expect(hub.db.select().from(jobs).all()).toMatchObject([{ kind: "jobs.prune", doneAt: null, attempts: 0 }]);
	});
});
