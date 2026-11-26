import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { deliveryStates, type WebhookEvent, webhookFormats } from "../../../shared/webhooks.js";
import type { WebhookData } from "../../notify/webhook-payload.js";
import { projects } from "./projects.js";

/**
 * A project's webhooks (spec §5.1, §10.2): the URL (a bearer secret for chat services) and the signing secret sealed
 * (`webhookCrypto()`), `url_hint` what lists show; the events it chose (JSON). Deleted with the project.
 */
export const webhooks = sqliteTable(
	"webhooks",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		projectId: integer("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		urlEnc: text("url_enc").notNull(),
		urlHint: text("url_hint").notNull(),
		format: text("format", { enum: webhookFormats }).notNull(),
		events: text("events_json", { mode: "json" }).$type<WebhookEvent[]>().notNull(),
		secretEnc: text("secret_enc").notNull(),
		enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		check("webhooks_format_check", sql`${table.format} in ('json', 'slack', 'discord', 'teams')`),
		index("webhooks_project_idx").on(table.projectId),
	],
);

/**
 * One delivery of an event to a webhook and its last attempt (spec §5.1): `data_json` the generic payload without
 * its timestamp, `response_excerpt` at most 500 characters, `error` a fixed text, never the URL. Deleted with the
 * webhook.
 */
export const webhookDeliveries = sqliteTable(
	"webhook_deliveries",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		webhookId: integer("webhook_id")
			.notNull()
			.references(() => webhooks.id, { onDelete: "cascade" }),
		eventId: text("event_id").notNull(),
		event: text("event").notNull(),
		data: text("data_json", { mode: "json" }).$type<WebhookData>().notNull(),
		state: text("state", { enum: deliveryStates }).notNull(),
		attempts: integer("attempts").notNull().default(0),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		lastAttemptAt: integer("last_attempt_at", { mode: "timestamp_ms" }),
		nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }),
		responseStatus: integer("response_status"),
		responseMs: integer("response_ms"),
		responseExcerpt: text("response_excerpt"),
		error: text("error"),
	},
	(table) => [
		check(
			"webhook_deliveries_state_check",
			sql`${table.state} in ('pending', 'retrying', 'succeeded', 'failed', 'skipped')`,
		),
		index("webhook_deliveries_webhook_idx").on(table.webhookId, sql`${table.id} desc`),
	],
);
