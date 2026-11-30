import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { jobs, user, webhookDeliveries } from "../src/server/db/schema/index.js";
import { cancelJob, countJobs, JOBS_PAGE_SIZE, listJobs, listRecurring, retryJob } from "../src/server/jobs/inspect.js";
import { claimJob, enqueue } from "../src/server/jobs/queue.js";
import { ensureRecurring } from "../src/server/jobs/recurring.js";
import type { JobHandlers } from "../src/server/jobs/worker.js";
import { queueDelivery } from "../src/server/notify/deliveries.js";
import { eventId } from "../src/server/notify/events.js";
import { MailError } from "../src/server/notify/mailer.js";
import { testData } from "../src/server/notify/webhook-payload.js";
import { createWebhook, webhookCrypto } from "../src/server/notify/webhooks.js";
import { createProject } from "../src/server/projects.js";
import { changeDeliverySettings } from "../src/server/settings.js";
import { ADMIN, call, HUB_URL, runJobs, signedIn, testApp, webhookReceiver } from "./helpers.js";

const OPEN = { emailBudget: 10 };
const SLACK = "https://hooks.slack.com/services/T0/B1/secretpath99";

/** A hub whose queue holds one job in each state, and the ids of these jobs. */
async function queueInStates() {
	const hub = testApp();
	await signedIn(hub.app);
	const adminId = hub.db.select({ id: user.id }).from(user).where(eq(user.email, ADMIN.email)).get()?.id ?? "";
	const now = hub.clock.now();
	const add = (payload: object, kind: "email.send" | "notify.fan_out" = "email.send") => {
		hub.db.transaction((tx) => enqueue(tx, { kind, payload: payload as never, runAt: new Date(now.getTime() - 1000) }));
		return hub.db.select({ id: jobs.id }).from(jobs).orderBy(jobs.id).all().at(-1)?.id ?? 0;
	};
	const set = (id: number, values: Partial<typeof jobs.$inferInsert>) =>
		hub.db.update(jobs).set(values).where(eq(jobs.id, id)).run();
	const pending = add({ template: "passwordChanged", userId: adminId });
	const running = add({ template: "invitation", invitationId: 1, sealedToken: "v1.sealed-token-value" });
	set(running, { attempts: 1, lockedUntil: new Date(now.getTime() + 60_000) });
	const retrying = add({ template: "passwordChanged", userId: "gone-user" });
	set(retrying, { attempts: 2, lastError: "SMTP 451", runAt: new Date(now.getTime() + 300_000) });
	const dead = add({ template: "passwordChanged", userId: adminId });
	set(dead, { attempts: 6, lastError: "SMTP 550", failedAt: now });
	const done = add({ template: "passwordChanged", userId: adminId });
	set(done, { attempts: 1, doneAt: now });
	return { hub, now, adminId, ids: { pending, running, retrying, dead, done }, add, set };
}

describe("the jobs view's reads", () => {
	it("computes each state, leaves done jobs out, and counts per state", async () => {
		const { hub, now, ids } = await queueInStates();

		const listed = listJobs(hub.db, {}, now);

		expect(listed.jobs.map((job) => [job.id, job.state])).toEqual([
			[ids.dead, "dead"],
			[ids.retrying, "retrying"],
			[ids.running, "running"],
			[ids.pending, "pending"],
		]);
		expect(countJobs(hub.db, undefined, now)).toEqual({ pending: 1, running: 1, retrying: 1, dead: 1 });
		expect(listJobs(hub.db, { state: "dead" }, now).jobs.map((job) => job.id)).toEqual([ids.dead]);
		const retrying = listed.jobs.find((job) => job.id === ids.retrying);
		expect(retrying).toMatchObject({
			kind: "email",
			attempts: 2,
			maxAttempts: 6,
			lastError: "SMTP 451",
			nextAttemptAt: new Date(now.getTime() + 300_000).toISOString(),
			failedAt: null,
		});
		expect(listed.jobs.find((job) => job.id === ids.running)?.nextAttemptAt).toBeNull();
		expect(listed.jobs.find((job) => job.id === ids.dead)?.nextAttemptAt).toBeNull();
	});

	it("summarises e-mails with the recipient's name, never their address or a token", async () => {
		const { hub, now, ids, add, adminId } = await queueInStates();
		const issuedAt = now.toISOString();
		const reset = add({ template: "passwordReset", userId: adminId, sealedToken: "v1.sealed-token-value", issuedAt });
		const link = add({ template: "signInLink", userId: adminId, sealedToken: "v1.sealed-token-value", issuedAt });

		const listed = listJobs(hub.db, {}, now);
		const summary = (id: number) => listed.jobs.find((job) => job.id === id)?.summary;

		expect(summary(reset)).toEqual({ kind: "email", template: "passwordReset", recipient: ADMIN.name });
		expect(summary(link)).toEqual({ kind: "email", template: "signInLink", recipient: ADMIN.name });
		expect(summary(ids.pending)).toEqual({ kind: "email", template: "passwordChanged", recipient: ADMIN.name });
		expect(summary(ids.running)).toEqual({ kind: "email", template: "invitation", recipient: null });
		expect(summary(ids.retrying)).toEqual({ kind: "email", template: "passwordChanged", recipient: null });
		const text = JSON.stringify(listed);
		expect(text).not.toContain(ADMIN.email);
		expect(text).not.toContain("sealed-token-value");
	});

	it("filters by kind, the counters too, and summarises webhooks and events without URL or description", async () => {
		const { hub, now, add } = await queueInStates();
		const shop = createProject(hub.db, { name: "Shop", color: "orange" });
		const created = createWebhook(hub.db, webhookCrypto(hub.config), shop.id, {
			url: SLACK,
			format: "slack",
			events: ["report.created"],
			enabled: true,
		});
		if (created === "limit") throw new Error("limit");
		queueDelivery(
			hub.db,
			created.row.id,
			testData(eventId(), { name: "Hub", url: HUB_URL, language: "en" }, shop),
			now,
		);
		const event = {
			type: "report.created",
			project: { id: shop.id, name: "Shop" },
			reports: [{ description: "Secret words" }],
		};
		add({ event }, "notify.fan_out");

		const webhooksOnly = listJobs(hub.db, { kind: "webhook" }, now);
		const events = listJobs(hub.db, { kind: "event" }, now);

		expect(webhooksOnly.jobs.map((job) => job.summary)).toEqual([
			{ kind: "webhook", format: "slack", project: "Shop", event: "test" },
		]);
		expect(events.jobs.map((job) => job.summary)).toEqual([{ kind: "event", type: "report.created", project: "Shop" }]);
		expect(countJobs(hub.db, "webhook", now)).toEqual({ pending: 1, running: 0, retrying: 0, dead: 0 });
		const text = JSON.stringify([webhooksOnly, events]);
		expect(text).not.toContain("secretpath99");
		expect(text).not.toContain("Secret words");

		hub.db.delete(webhookDeliveries).run();
		expect(listJobs(hub.db, { kind: "webhook" }, now).jobs[0]?.summary).toEqual({
			kind: "webhook",
			format: null,
			project: null,
			event: null,
		});
	});

	// Earlier step-5 code trimmed a dead fan-out's payload to { event: { id, type } }; such rows still list.
	it("summarises a dead fan-out whose payload was trimmed, its project unknown", async () => {
		const { hub, now, add, set } = await queueInStates();
		const trimmed = add({ event: { id: "evt_1", type: "report.created" } }, "notify.fan_out");
		set(trimmed, { attempts: 6, lastError: "Error", failedAt: now });

		const events = listJobs(hub.db, { kind: "event" }, now);

		expect(events.jobs.map((job) => job.summary)).toEqual([{ kind: "event", type: "report.created", project: null }]);
	});

	it("shows recurring jobs apart, unless dead", async () => {
		const { hub, now } = await queueInStates();
		ensureRecurring(hub.db, now);

		expect(listJobs(hub.db, { kind: "maintenance" }, now).jobs).toEqual([]);
		expect(listRecurring(hub.db, now)).toEqual([
			{ id: expect.any(Number), kind: "maintenance", state: "pending", nextRunAt: expect.any(String), lastError: null },
		]);

		hub.db.update(jobs).set({ failedAt: now, lastError: "Unexpected error" }).where(eq(jobs.kind, "jobs.prune")).run();
		expect(listRecurring(hub.db, now)).toEqual([]);
		expect(listJobs(hub.db, { kind: "maintenance" }, now).jobs).toMatchObject([
			{ state: "dead", summary: { kind: "maintenance", task: "maintenance" } },
		]);
	});

	it("sorts the secret's reseal, the screenshots' sealing, the retention and Back up now into the maintenance", async () => {
		const { hub, now } = await queueInStates();
		hub.db.transaction((tx) => {
			enqueue(tx, { kind: "security.reseal", payload: {} });
			enqueue(tx, { kind: "security.seal_screenshots", payload: {} });
			enqueue(tx, { kind: "privacy.retention", payload: {} });
			enqueue(tx, { kind: "backup.run", payload: { name: "fixthisplz-2026-11-26-101112-manual.db" } });
		});

		expect(listJobs(hub.db, { kind: "maintenance" }, now).jobs.map((job) => job.summary)).toEqual([
			{ kind: "maintenance", task: "backup" },
			{ kind: "maintenance", task: "retention" },
			{ kind: "maintenance", task: "sealScreenshots" },
			{ kind: "maintenance", task: "reseal" },
		]);
	});

	it("pages newest first, the cursor leading to the next page", async () => {
		const { hub, now, add } = await queueInStates();
		for (let index = 0; index < JOBS_PAGE_SIZE; index += 1) add({ template: "passwordChanged", userId: "x" });

		const first = listJobs(hub.db, {}, now);
		const second = listJobs(hub.db, { cursor: Number(first.next) }, now);

		expect(first.jobs).toHaveLength(JOBS_PAGE_SIZE);
		expect(second.jobs).toHaveLength(4);
		expect(second.next).toBeNull();
		expect(Math.min(...first.jobs.map((job) => job.id))).toBeGreaterThan(Math.max(...second.jobs.map((job) => job.id)));
	});
});

describe("retryJob() and cancelJob()", () => {
	const noHandlers: JobHandlers = {};

	it("runs a dead job again with a fresh count, and a retry scheduled now", async () => {
		const { hub, now, ids } = await queueInStates();

		expect(retryJob(hub.db, noHandlers, ids.dead, now)).toMatchObject({ state: "pending", attempts: 0 });
		expect(retryJob(hub.db, noHandlers, ids.retrying, now)).toMatchObject({
			state: "retrying",
			attempts: 2,
			nextAttemptAt: now.toISOString(),
		});
		expect(claimJob(hub.db, now, OPEN)?.id).toBeDefined();
	});

	it("cancels a pending job, which becomes dead and can be retried", async () => {
		const { hub, now, ids } = await queueInStates();

		expect(cancelJob(hub.db, noHandlers, ids.pending, now)).toMatchObject({ state: "dead", lastError: "Cancelled" });
		expect(retryJob(hub.db, noHandlers, ids.pending, now)).toMatchObject({ state: "pending" });
	});

	it("cancels a job waiting for a retry, but not the recurring maintenance waiting for one", async () => {
		const { hub, now, ids, set } = await queueInStates();
		ensureRecurring(hub.db, now);
		const recurring = listRecurring(hub.db, now)[0]?.id ?? 0;
		set(recurring, { attempts: 1, lastError: "disk full" });

		expect(cancelJob(hub.db, noHandlers, ids.retrying, now)).toMatchObject({ state: "dead", lastError: "Cancelled" });
		expect(listRecurring(hub.db, now)[0]).toMatchObject({ state: "retrying" });
		expect(cancelJob(hub.db, noHandlers, recurring, now)).toBe("state");
	});

	it("refuses what the state does not allow, and an unknown or done job", async () => {
		const { hub, now, ids } = await queueInStates();
		ensureRecurring(hub.db, now);
		const recurring = listRecurring(hub.db, now)[0]?.id ?? 0;

		expect(retryJob(hub.db, noHandlers, ids.pending, now)).toBe("state");
		expect(retryJob(hub.db, noHandlers, ids.running, now)).toBe("state");
		expect(cancelJob(hub.db, noHandlers, ids.running, now)).toBe("state");
		expect(cancelJob(hub.db, noHandlers, ids.dead, now)).toBe("state");
		expect(cancelJob(hub.db, noHandlers, recurring, now)).toBe("state");
		expect(retryJob(hub.db, noHandlers, ids.done, now)).toBe("unknown");
		expect(cancelJob(hub.db, noHandlers, 9999, now)).toBe("unknown");
	});

	it("marks a cancelled webhook delivery skipped, and a retried one retrying, then delivered", async () => {
		const hub = testApp({ env: { FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS: "true" } });
		const session = await signedIn(hub.app);
		const receiver = await webhookReceiver();
		receiver.answer = (_request, response) => response.writeHead(500).end();
		changeDeliverySettings(hub.db, { maxAttempts: 1, retryDelaysSeconds: [] });
		const shop = createProject(hub.db, { name: "Shop", color: "orange" });
		const base = `/api/v1/projects/${shop.id}/webhooks`;
		const created = await call(hub.app, "POST", base, {
			session,
			body: { url: receiver.url, format: "json", events: ["report.created"] },
		});
		const wid = ((await created.json()) as { webhook: { id: number } }).webhook.id;
		const deliver = () =>
			queueDelivery(
				hub.db,
				wid,
				testData(eventId(), { name: "Hub", url: HUB_URL, language: "en" }, shop),
				hub.clock.now(),
			);
		const jobOf = (deliveryId: number) =>
			hub.db
				.select()
				.from(jobs)
				.all()
				.find((job) => (job.payload as { deliveryId?: number }).deliveryId === deliveryId);
		const stateOf = (deliveryId: number) =>
			hub.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, deliveryId)).get()?.state;

		const cancelled = deliver();
		expect(cancelJob(hub.db, hub.handlers, jobOf(cancelled.id)?.id ?? 0, hub.clock.now())).toMatchObject({
			state: "dead",
		});
		expect(stateOf(cancelled.id)).toBe("skipped");

		changeDeliverySettings(hub.db, { maxAttempts: 2, retryDelaysSeconds: [60] });
		const waiting = deliver();
		await runJobs(hub);
		expect(stateOf(waiting.id)).toBe("retrying");
		expect(cancelJob(hub.db, hub.handlers, jobOf(waiting.id)?.id ?? 0, hub.clock.now())).toMatchObject({
			state: "dead",
		});
		expect(stateOf(waiting.id)).toBe("skipped");
		changeDeliverySettings(hub.db, { maxAttempts: 1, retryDelaysSeconds: [] });

		const failed = deliver();
		await runJobs(hub);
		expect(stateOf(failed.id)).toBe("failed");
		receiver.answer = (_request, response) => response.writeHead(204).end();
		expect(retryJob(hub.db, hub.handlers, jobOf(failed.id)?.id ?? 0, hub.clock.now())).toMatchObject({
			state: "pending",
		});
		expect(stateOf(failed.id)).toBe("retrying");
		await runJobs(hub);
		expect(stateOf(failed.id)).toBe("succeeded");
	});
});

describe("dead jobs", () => {
	it("keep their payload, so an e-mail can be sent again; done ones keep only what is not secret", async () => {
		const hub = testApp({ email: true });
		const session = await signedIn(hub.app);
		hub.mailer.failures.push(new MailError("SMTP 550", true));
		await call(hub.app, "POST", "/api/v1/invitations", { session, body: { email: "nora@example.com", role: "admin" } });
		await runJobs(hub);
		const [dead] = hub.db.select().from(jobs).all();
		expect(dead).toMatchObject({ lastError: "SMTP 550", payload: { sealedToken: expect.stringMatching(/^v1\./) } });

		retryJob(hub.db, hub.handlers, dead?.id ?? 0, hub.clock.now());
		await runJobs(hub);

		expect(hub.mailer.sent.map((email) => email.to)).toEqual(["nora@example.com"]);
		expect(hub.db.select().from(jobs).get()?.payload).toEqual({
			template: "invitation",
			invitationId: expect.any(Number),
		});
	});

	it("fails an e-mail trimmed before dead jobs kept their payload: it cannot be sent again", async () => {
		const hub = testApp({ email: true });
		await signedIn(hub.app);
		const now = hub.clock.now();
		hub.db.transaction((tx) =>
			enqueue(tx, { kind: "email.send", payload: { template: "invitation", invitationId: 1 } as never, runAt: now }),
		);
		const id = hub.db.select().from(jobs).get()?.id ?? 0;
		hub.db.update(jobs).set({ failedAt: now, attempts: 6, lastError: "SMTP 550" }).where(eq(jobs.id, id)).run();

		retryJob(hub.db, hub.handlers, id, now);
		await runJobs(hub);

		expect(hub.db.select().from(jobs).get()).toMatchObject({
			lastError: "Cannot be sent again",
			failedAt: expect.any(Date),
		});
		expect(hub.mailer.sent).toEqual([]);
	});
});
