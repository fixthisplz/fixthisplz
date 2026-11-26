import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "./auth.js";

/** One person's dashboard options (spec §5.1, §9); no row means every default. Deleted with the person. */
export const userPreferences = sqliteTable("user_preferences", {
	userId: text("user_id")
		.primaryKey()
		.references(() => user.id, { onDelete: "cascade" }),
	closeReportOnClickOutside: integer("close_report_on_click_outside", { mode: "boolean" }).notNull().default(false),
});
