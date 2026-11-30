import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { webhookDeliveries, webhooks } from "../src/server/db/schema/index.js";
import { recurringHandlers } from "../src/server/jobs/recurring.js";
import { pruneDeliveries } from "../src/server/notify/deliveries.js";
import { testData } from "../src/server/notify/webhook-payload.js";
import { createProject } from "../src/server/projects.js";
import { changeDeliverySettings, changeGeneralSettings, readDeliverySettings } from "../src/server/settings.js";
import { DEFAULT_DELIVERY_SETTINGS } from "../src/shared/settings-values.js";
import { call, runJobs, signedIn, type TestSession, testApp, webhookReceiver } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

const MINUTE = 60_000;
const LOCAL = { FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS: "true" };

type Received = { id: string; event: string; timestamp: string; report: { id: number; excerpt: string } | null };

/** A hub posting to local receivers, with its admin and the project Shop. */
async function deliveryHub() {
	const hub = testApp({ env: LOCAL });
	const admin = await signedIn(hub.app);
	const shop = createProject(hub.db, { name: "Shop", color: "orange" });
	const base = `/api/v1/projects/${shop.id}/webhooks`;
	const addWebhook = async (body: { url: string; format?: string; events?: string[]; enabled?: boolean }) => {
		const response = await call(hub.app, "POST", base, {
			session: admin,
			body: { format: "json", events: ["report.created", "report.status_changed", "report.assigned"], ...body },
		});
		expect(response.status).toBe(201);
		return (await response.json()) as { webhook: { id: number }; secret: string };
	};
	const deliveries = (webhookId: number) =>
		hub.db
			.select()
			.from(webhookDeliveries)
			.where(eq(webhookDeliveries.webhookId, webhookId))
			.orderBy(webhookDeliveries.id)
			.all();
	const send = (advanceMs = 0) => runJobs(hub, { advanceMs });
	return { hub, admin, shop, base, addWebhook, deliveries, send };
}

type Hub = Awaited<ReturnType<typeof deliveryHub>>;

const patch = (hub: Hub, session: TestSession, id: number, body: unknown) =>
	call(hub.hub.app, "PATCH", `/api/v1/reports/${id}`, { session, body });

/** A report of Shop, with its `report.created` deliveries already sent. */
async function sentReport(hub: Hub, options: Parameters<typeof addReport>[2] = {}) {
	const id = await addReport(hub.hub, hub.shop.id, options);
	await hub.send();
	return id;
}

describe("webhook deliveries", () => {
	it("posts a new report, signed, without anything about the reporter, to the webhooks that chose it", async () => {
		const hub = await deliveryHub();
		const receiver = await webhookReceiver();
		const other = await webhookReceiver();
		const off = await webhookReceiver();
		const { webhook, secret } = await hub.addWebhook({ url: receiver.url });
		await hub.addWebhook({ url: other.url, events: ["report.assigned"] });
		await hub.addWebhook({ url: off.url, enabled: false });
		changeGeneralSettings(hub.hub.db, { hubName: "Acme bugs" });

		const id = await sentReport(hub, { reporterEmail: "visitor@example.org", description: "d".repeat(300) });

		expect(receiver.received).toHaveLength(1);
		expect(other.received).toHaveLength(0);
		expect(off.received).toHaveLength(0);
		const [received] = receiver.received;
		const body = received?.body ?? "";
		expect(body).not.toContain("visitor@example.org");
		expect(JSON.parse(body)).toMatchObject({
			event: "report.created",
			timestamp: hub.hub.clock.now().toISOString(),
			hub: { name: "Acme bugs" },
			report: { id, excerpt: `${"d".repeat(139)}…` },
			actor: null,
		});
		expect(received?.headers["x-fixthisplz-signature"]).toBe(
			`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
		);
		expect(hub.deliveries(webhook.id)).toMatchObject([
			{ event: "report.created", state: "succeeded", attempts: 1, responseStatus: 204, error: null },
		]);
	});

	it("sends a triage change once per subscribed webhook, and a bulk one per report in JSON but once in chat", async () => {
		const hub = await deliveryHub();
		const ids = [await sentReport(hub), await sentReport(hub), await sentReport(hub)];
		const generic = await webhookReceiver();
		const chat = await webhookReceiver();
		await hub.addWebhook({ url: generic.url, events: ["report.status_changed"] });
		await hub.addWebhook({ url: chat.url, format: "slack", events: ["report.status_changed"] });

		await patch(hub, hub.admin, ids[0] as number, { status: "confirmed" });
		await hub.send();
		expect(generic.received).toHaveLength(1);
		expect(chat.received.map((request) => JSON.parse(request.body).text)).toEqual([`Status changed: Report #1`]);

		const bulk = await call(hub.hub.app, "POST", "/api/v1/reports/bulk", {
			session: hub.admin,
			body: { ids, action: "status", value: "fixed" },
		});
		expect(bulk.status).toBe(204);
		await hub.send();

		const bulkGeneric = generic.received.slice(1).map((request) => JSON.parse(request.body) as Received);
		expect(bulkGeneric.map((sent) => sent.report?.id).sort()).toEqual([...ids].sort());
		expect(new Set(bulkGeneric.map((sent) => sent.id)).size).toBe(1);
		expect(chat.received.slice(1).map((request) => JSON.parse(request.body).text)).toEqual([
			"3 reports: status → Fixed",
		]);
	});

	it("sends nothing for New → Seen, nor for an unassignment", async () => {
		const hub = await deliveryHub();
		const id = await sentReport(hub);
		await patch(hub, hub.admin, id, {
			assigneeId: (await (await call(hub.hub.app, "GET", "/api/v1/me", { session: hub.admin })).json()).id,
		});
		await hub.send();
		const receiver = await webhookReceiver();
		await hub.addWebhook({ url: receiver.url });

		await call(hub.hub.app, "POST", `/api/v1/reports/${id}/seen`, { session: hub.admin });
		await patch(hub, hub.admin, id, { assigneeId: null });
		await hub.send();

		expect(receiver.received).toHaveLength(0);
	});

	it("retries on the queue's delays, then marks the delivery failed, never logging the URL", async () => {
		const hub = await deliveryHub();
		const receiver = await webhookReceiver();
		receiver.answer = (_request, response) => response.writeHead(503).end("busy");
		const { webhook } = await hub.addWebhook({ url: receiver.url });
		changeDeliverySettings(hub.hub.db, { maxAttempts: 3, retryDelaysSeconds: [60, 300] });

		await sentReport(hub);
		const start = hub.hub.clock.now().getTime();
		expect(hub.deliveries(webhook.id)).toMatchObject([
			{
				state: "retrying",
				attempts: 1,
				nextAttemptAt: new Date(start + MINUTE),
				responseStatus: 503,
				responseExcerpt: "busy",
				error: "HTTP 503",
			},
		]);
		await hub.send(MINUTE);
		expect(hub.deliveries(webhook.id)).toMatchObject([{ state: "retrying", attempts: 2 }]);
		await hub.send(5 * MINUTE);

		expect(receiver.received).toHaveLength(3);
		expect(hub.deliveries(webhook.id)).toMatchObject([{ state: "failed", attempts: 3, nextAttemptAt: null }]);
		expect(JSON.stringify(hub.hub.logs)).not.toContain(receiver.url);
		expect(JSON.stringify(hub.deliveries(webhook.id))).not.toContain(new URL(receiver.url).port);
	});

	it("fails at once on a 4xx answer", async () => {
		const hub = await deliveryHub();
		const receiver = await webhookReceiver();
		receiver.answer = (_request, response) => response.writeHead(404).end();
		const { webhook } = await hub.addWebhook({ url: receiver.url });

		await sentReport(hub);

		expect(hub.deliveries(webhook.id)).toMatchObject([{ state: "failed", attempts: 1, error: "HTTP 404" }]);
	});

	it("skips a delivery whose webhook was disabled before it was sent, and one whose webhook was deleted", async () => {
		const hub = await deliveryHub();
		const disabled = await webhookReceiver();
		const deleted = await webhookReceiver();
		const first = await hub.addWebhook({ url: disabled.url });
		const second = await hub.addWebhook({ url: deleted.url });
		await addReport(hub.hub, hub.shop.id);
		await hub.send();
		expect(disabled.received).toHaveLength(1);

		await addReport(hub.hub, hub.shop.id);
		await call(hub.hub.app, "PATCH", `${hub.base}/${first.webhook.id}`, {
			session: hub.admin,
			body: { enabled: false },
		});
		const fanOut = await runJobsUntilQueued(hub);
		await call(hub.hub.app, "DELETE", `${hub.base}/${second.webhook.id}`, { session: hub.admin });
		await hub.send();

		expect(fanOut).toBeGreaterThan(0);
		expect(disabled.received).toHaveLength(1);
		expect(deleted.received).toHaveLength(1);
		expect(hub.deliveries(first.webhook.id).map((row) => row.state)).toEqual(["succeeded"]);
		expect(hub.hub.logs).toContainEqual(expect.objectContaining({ message: "job skipped", reason: "Webhook deleted" }));
	});
});

/** Runs the fan-out only, so the deliveries it queues are not sent yet; answers how many are pending. */
async function runJobsUntilQueued(hub: Hub): Promise<number> {
	// Concurrency 1: one run claims the fan-out alone.
	changeDeliverySettings(hub.hub.db, { concurrency: 1 });
	await hub.hub.worker.runDue();
	changeDeliverySettings(hub.hub.db, { concurrency: DEFAULT_DELIVERY_SETTINGS.concurrency });
	return hub.hub.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.state, "pending")).all().length;
}

describe("redelivery", () => {
	it("sends a finished delivery again with the same event id, a new timestamp and signature", async () => {
		const hub = await deliveryHub();
		const receiver = await webhookReceiver();
		const { webhook } = await hub.addWebhook({ url: receiver.url });
		await sentReport(hub);
		const [original] = hub.deliveries(webhook.id);
		hub.hub.clock.advance(MINUTE);

		const response = await call(hub.hub.app, "POST", `${hub.base}/${webhook.id}/deliveries/${original?.id}/redeliver`, {
			session: hub.admin,
		});
		expect(response.status).toBe(202);
		expect(await response.json()).toMatchObject({ delivery: { eventId: original?.eventId, state: "pending" } });
		await hub.send();

		const [first, second] = receiver.received.map((request) => JSON.parse(request.body) as Received);
		expect(second?.id).toBe(first?.id);
		expect(second?.timestamp).not.toBe(first?.timestamp);
		expect(receiver.received[1]?.headers["x-fixthisplz-signature"]).not.toBe(
			receiver.received[0]?.headers["x-fixthisplz-signature"],
		);
		expect(hub.deliveries(webhook.id).map((row) => row.state)).toEqual(["succeeded", "succeeded"]);
	});

	it("refuses a delivery still pending or retrying, and another webhook's delivery", async () => {
		const hub = await deliveryHub();
		const receiver = await webhookReceiver();
		receiver.answer = (_request, response) => response.writeHead(500).end();
		const { webhook } = await hub.addWebhook({ url: receiver.url });
		const other = await hub.addWebhook({ url: receiver.url, events: ["report.assigned"] });
		await sentReport(hub);
		const [retrying] = hub.deliveries(webhook.id);
		const path = (wid: number) => `${hub.base}/${wid}/deliveries/${retrying?.id}/redeliver`;

		const pending = await call(hub.hub.app, "POST", path(webhook.id), { session: hub.admin });
		const elsewhere = await call(hub.hub.app, "POST", path(other.webhook.id), { session: hub.admin });

		expect(pending.status).toBe(409);
		expect(await pending.json()).toMatchObject({ code: "hub_delivery_pending" });
		expect(elsewhere.status).toBe(404);
	});
});

describe("the delivery log", () => {
	it("pages the deliveries newest first with a cursor", async () => {
		const hub = await deliveryHub();
		const receiver = await webhookReceiver();
		const { webhook } = await hub.addWebhook({ url: receiver.url });
		const data = testData(
			"evt_page",
			{ name: "Hub", url: "https://bugs.example.com", language: "en" },
			{ id: hub.shop.id, name: "Shop" },
		);
		hub.hub.db
			.insert(webhookDeliveries)
			.values(
				Array.from({ length: 55 }, () => ({
					webhookId: webhook.id,
					eventId: "evt_page",
					event: "test",
					data,
					state: "succeeded" as const,
					createdAt: new Date(),
				})),
			)
			.run();
		const page = async (cursor?: string) => {
			const response = await call(
				hub.hub.app,
				"GET",
				`${hub.base}/${webhook.id}/deliveries${cursor ? `?cursor=${cursor}` : ""}`,
				{ session: hub.admin },
			);
			return (await response.json()) as { deliveries: { id: number }[]; next: string | null };
		};

		const first = await page();
		const second = await page(first.next ?? "");
		const ids = [...first.deliveries, ...second.deliveries].map((delivery) => delivery.id);

		expect(first.deliveries).toHaveLength(50);
		expect(second).toMatchObject({ next: null });
		expect(second.deliveries).toHaveLength(5);
		expect(ids).toEqual([...ids].sort((a, b) => b - a));
		expect(new Set(ids).size).toBe(55);
		const bad = await call(hub.hub.app, "GET", `${hub.base}/${webhook.id}/deliveries?cursor=abc`, {
			session: hub.admin,
		});
		expect(bad.status).toBe(400);
	});
});

describe("pruneDeliveries()", () => {
	const DAY = 86_400_000;

	/** A webhook with `finished` succeeded deliveries, one a day older each, and one pending delivery 400 days old. */
	async function filledLog(finished: number) {
		const hub = await deliveryHub();
		const { webhook } = await hub.addWebhook({ url: (await webhookReceiver()).url });
		const now = new Date();
		const data = testData(
			"evt_old",
			{ name: "Hub", url: "https://bugs.example.com", language: "en" },
			{ id: hub.shop.id, name: "Shop" },
		);
		const row = (state: "succeeded" | "pending", ageDays: number) => ({
			webhookId: webhook.id,
			eventId: "evt_old",
			event: "test",
			data,
			state,
			createdAt: new Date(now.getTime() - ageDays * DAY),
		});
		hub.hub.db
			.insert(webhookDeliveries)
			.values([
				row("pending", 400),
				...Array.from({ length: finished }, (_, index) => row("succeeded", finished - index)),
			])
			.run();
		const left = () => hub.deliveries(webhook.id).map((delivery) => delivery.state);
		return { hub, now, left };
	}

	it("keeps the newest deliveries of each webhook, all with no limit, and never a pending one", async () => {
		const { hub, now, left } = await filledLog(12);
		const settings = { ...readDeliverySettings(hub.hub.db), deliveryRetentionDays: null };

		pruneDeliveries(hub.hub.db, { ...settings, deliveriesKept: null }, now);
		expect(left()).toHaveLength(13);
		pruneDeliveries(hub.hub.db, { ...settings, deliveriesKept: 10 }, now);
		expect(left()).toEqual(["pending", ...Array(10).fill("succeeded")]);
	});

	it("deletes the deliveries older than the retention, none when kept forever", async () => {
		const { hub, now, left } = await filledLog(12);
		const settings = { ...readDeliverySettings(hub.hub.db), deliveriesKept: null };

		pruneDeliveries(hub.hub.db, { ...settings, deliveryRetentionDays: null }, now);
		expect(left()).toHaveLength(13);
		pruneDeliveries(hub.hub.db, { ...settings, deliveryRetentionDays: 5 }, now);
		expect(left()).toEqual(["pending", ...Array(5).fill("succeeded")]);
	});

	it("runs with the daily maintenance", async () => {
		const { hub, now, left } = await filledLog(12);
		changeDeliverySettings(hub.hub.db, { deliveriesKept: 10, deliveryRetentionDays: null });
		const prune = recurringHandlers({ db: hub.hub.db, dataDir: hub.hub.config.dataDir, log: () => {} })["jobs.prune"];

		await prune?.run(
			{},
			{ id: 0, kind: "jobs.prune", payload: {}, attempts: 1 },
			{
				now,
				settings: readDeliverySettings(hub.hub.db),
			},
		);

		expect(left()).toHaveLength(11);
		expect(hub.hub.db.select().from(webhooks).all()).toHaveLength(1);
	});
});
