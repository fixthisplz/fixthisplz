import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { DeliverySettings } from "../../shared/settings-values.js";
import { type Delivery, webhookEvents } from "../../shared/webhooks.js";
import type { HubDatabase } from "../db/database.js";
import { webhookDeliveries, webhooks } from "../db/schema/index.js";
import { enqueue } from "../jobs/queue.js";
import type { EmailHub } from "./email-templates.js";
import type { HubEvent } from "./events.js";
import { summaryData, type WebhookData, type WebhookSourceEvent, webhookData } from "./webhook-payload.js";

/** A `webhook_deliveries` row. */
export type DeliveryRow = typeof webhookDeliveries.$inferSelect;

/** The deliveries of one page of a webhook's log. */
export const DELIVERIES_PAGE_SIZE = 50;

const FINISHED = ["succeeded", "failed", "skipped"] as const;
const DAY_MS = 86_400_000;

/**
 * Forgets the queue's copies of these reports, in the caller's transaction (spec §11.2, §11.3): the webhook
 * deliveries carrying one (log entries included) with their `webhook.deliver` jobs, and the fan-outs and team e-mails
 * whose event names one, whatever their state. A bulk event naming one among others goes whole: the other reports
 * lose that notification, a deleted or erased report never travels further.
 */
export function forgetReportsInQueue(tx: Pick<HubDatabase, "run">, reportIds: number[]): void {
	// The ids as one JSON parameter: a list of bound values could pass SQLite's limit.
	const named = sql`(SELECT value FROM json_each(${JSON.stringify(reportIds)}))`;
	const deliveries = sql`(SELECT id FROM webhook_deliveries WHERE json_extract(data_json, '$.report.id') IN ${named})`;
	tx.run(
		sql`DELETE FROM jobs WHERE kind = 'webhook.deliver' AND json_extract(payload_json, '$.deliveryId') IN ${deliveries}`,
	);
	tx.run(sql`DELETE FROM webhook_deliveries WHERE id IN ${deliveries}`);
	tx.run(sql`DELETE FROM jobs WHERE kind IN ('notify.fan_out', 'email.send') AND EXISTS (
		SELECT 1 FROM json_each(payload_json, '$.event.reports') AS named WHERE json_extract(named.value, '$.id') IN ${named})`);
}

/** Adds a pending delivery of `data` to a webhook's log, without a job (the Test button sends it at once). */
export function insertDelivery(db: HubDatabase, webhookId: number, data: WebhookData, now: Date): DeliveryRow {
	return db
		.insert(webhookDeliveries)
		.values({ webhookId, eventId: data.id, event: data.event, data, state: "pending", createdAt: now })
		.returning()
		.get();
}

/** Adds a pending delivery of `data` to a webhook and queues its `webhook.deliver` job, in the caller's transaction. */
export function queueDelivery(db: HubDatabase, webhookId: number, data: WebhookData, now: Date): DeliveryRow {
	const row = insertDelivery(db, webhookId, data, now);
	enqueue(db, { kind: "webhook.deliver", payload: { deliveryId: row.id } });
	return row;
}

const isWebhookEvent = (event: HubEvent): event is WebhookSourceEvent =>
	(webhookEvents as readonly string[]).includes(event.type);

// A delivery's place in its event: the report it carries, or the summary of a bulk action.
const placeOf = (data: WebhookData) => data.report?.id ?? "summary";

/**
 * Queues, in the caller's transaction, the deliveries of an event to the project's enabled webhooks that chose it
 * (spec §10.2): in generic JSON one per report, in the chat formats one message, a summary for a bulk action. As in
 * the plugin, removing an assignee sends nothing. A fan-out run again after a crash adds none twice.
 */
export function queueWebhookDeliveries(
	db: HubDatabase,
	event: HubEvent,
	{ hub, excerptLength, now }: { hub: EmailHub; excerptLength: number; now: Date },
): void {
	if (!isWebhookEvent(event)) return;
	if (event.type === "report.assigned" && event.change.to === null) return;
	const subscribed = db
		.select({ id: webhooks.id, format: webhooks.format, events: webhooks.events })
		.from(webhooks)
		.where(and(eq(webhooks.projectId, event.project.id), eq(webhooks.enabled, true)))
		.all()
		.filter((webhook) => webhook.events.includes(event.type));
	for (const webhook of subscribed) {
		const already = new Set(
			db
				.select({ data: webhookDeliveries.data })
				.from(webhookDeliveries)
				.where(and(eq(webhookDeliveries.webhookId, webhook.id), eq(webhookDeliveries.eventId, event.id)))
				.all()
				.map((row) => placeOf(row.data)),
		);
		const datas =
			webhook.format === "json" || event.reports.length === 1
				? event.reports.map((report) => webhookData(event, report, hub, excerptLength))
				: [summaryData(event, hub)];
		for (const data of datas) {
			if (!already.has(placeOf(data))) queueDelivery(db, webhook.id, data, now);
		}
	}
}

/** One delivery of this webhook; undefined for another webhook's. */
export function findDelivery(db: HubDatabase, webhookId: number, id: number): DeliveryRow | undefined {
	return db
		.select()
		.from(webhookDeliveries)
		.where(and(eq(webhookDeliveries.id, id), eq(webhookDeliveries.webhookId, webhookId)))
		.get();
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

/** The API's `Delivery`. */
export function describeDelivery(row: DeliveryRow): Delivery {
	return {
		id: row.id,
		eventId: row.eventId,
		event: row.event as Delivery["event"],
		state: row.state,
		attempts: row.attempts,
		createdAt: row.createdAt.toISOString(),
		lastAttemptAt: iso(row.lastAttemptAt),
		nextAttemptAt: iso(row.nextAttemptAt),
		responseStatus: row.responseStatus,
		responseMs: row.responseMs,
		responseExcerpt: row.responseExcerpt,
		error: row.error,
	};
}

/** A page of a webhook's deliveries, newest first, after the delivery `before` (the cursor); `next` on a full page. */
export function listDeliveries(
	db: HubDatabase,
	webhookId: number,
	before?: number,
): { deliveries: Delivery[]; next: string | null } {
	const rows = db
		.select()
		.from(webhookDeliveries)
		.where(
			and(
				eq(webhookDeliveries.webhookId, webhookId),
				before === undefined ? undefined : lt(webhookDeliveries.id, before),
			),
		)
		.orderBy(desc(webhookDeliveries.id))
		.limit(DELIVERIES_PAGE_SIZE + 1)
		.all();
	const page = rows.slice(0, DELIVERIES_PAGE_SIZE);
	const last = page.at(-1);
	return {
		deliveries: page.map(describeDelivery),
		next: rows.length > DELIVERIES_PAGE_SIZE && last ? String(last.id) : null,
	};
}

/**
 * Sends a finished delivery again (spec §7.2): a new delivery with the same event id and data, its timestamp and
 * signature made when it is sent; `"pending"` while the original is still pending or retrying.
 */
export function redeliver(db: HubDatabase, delivery: DeliveryRow, now: Date): DeliveryRow | "pending" {
	if (delivery.state === "pending" || delivery.state === "retrying") return "pending";
	return db.transaction(() => queueDelivery(db, delivery.webhookId, delivery.data, now));
}

/**
 * The daily pruning of the delivery log (spec §10.4): per webhook, the finished deliveries beyond the newest
 * `deliveriesKept` and those older than `deliveryRetentionDays`; `null` lifts that limit. Pending and retrying
 * deliveries stay.
 */
export function pruneDeliveries(db: HubDatabase, settings: DeliverySettings, now: Date): void {
	if (settings.deliveryRetentionDays !== null) {
		const before = new Date(now.getTime() - settings.deliveryRetentionDays * DAY_MS);
		db.delete(webhookDeliveries)
			.where(and(inArray(webhookDeliveries.state, FINISHED), lt(webhookDeliveries.createdAt, before)))
			.run();
	}
	if (settings.deliveriesKept !== null) {
		db.$client
			.prepare(
				`DELETE FROM webhook_deliveries WHERE id IN (
					SELECT id FROM (
						SELECT id, ROW_NUMBER() OVER (PARTITION BY webhook_id ORDER BY id DESC) AS place
						FROM webhook_deliveries WHERE state IN ('succeeded', 'failed', 'skipped')
					) WHERE place > ?
				)`,
			)
			.run(settings.deliveriesKept);
	}
}
