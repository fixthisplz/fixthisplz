import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * The queue of e-mails, webhook deliveries, event fan-outs and maintenance (spec §5.1, §10.3). A job is due once
 * `run_at` has passed and its lease (`locked_until`) has not; it ends done or failed, never both. `dedupe_key` is unique
 * among the jobs still pending. `attempts` counts the attempts started, a lease cut off by a crash included.
 */
export const jobs = sqliteTable(
	"jobs",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		kind: text("kind").notNull(),
		payload: text("payload_json", { mode: "json" }).notNull(),
		dedupeKey: text("dedupe_key"),
		runAt: integer("run_at", { mode: "timestamp_ms" }).notNull(),
		attempts: integer("attempts").notNull().default(0),
		lockedUntil: integer("locked_until", { mode: "timestamp_ms" }),
		lastError: text("last_error"),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		doneAt: integer("done_at", { mode: "timestamp_ms" }),
		failedAt: integer("failed_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		index("jobs_due").on(table.runAt, table.id).where(sql`${table.doneAt} is null and ${table.failedAt} is null`),
		uniqueIndex("jobs_dedupe")
			.on(table.dedupeKey)
			.where(sql`${table.dedupeKey} is not null and ${table.doneAt} is null and ${table.failedAt} is null`),
		check("jobs_finished_check", sql`not (${table.doneAt} is not null and ${table.failedAt} is not null)`),
	],
);
