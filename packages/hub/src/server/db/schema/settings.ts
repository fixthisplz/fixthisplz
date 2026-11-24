import { sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Hub-wide settings set in the dashboard (retention, hub name…), one JSON value per key (spec §5.1). */
export const settings = sqliteTable("settings", {
	key: text("key").primaryKey(),
	value: text("value_json", { mode: "json" }).notNull(),
});
