import { sql } from "drizzle-orm";
import { check, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { LANGUAGES } from "../../../shared/languages.js";
import { user } from "./auth.js";

/** One person's dashboard options (spec §5.1, §9); no row means every default. Deleted with the person. */
export const userPreferences = sqliteTable(
	"user_preferences",
	{
		userId: text("user_id")
			.primaryKey()
			.references(() => user.id, { onDelete: "cascade" }),
		closeReportOnClickOutside: integer("close_report_on_click_outside", { mode: "boolean" }).notNull().default(false),
		/** The dashboard's and the e-mails' language; null: automatic (the browser, then the hub's default). */
		language: text("language", { enum: LANGUAGES }),
		/** Whether the good-practice tips are shown to this person (Settings → Preferences, spec §9). */
		showTips: integer("show_tips", { mode: "boolean" }).notNull().default(true),
	},
	(table) => [check("user_preferences_language_check", sql`${table.language} in ('en', 'fr')`)],
);

/** The tips each person hid (spec §9); a tip is shown again when its row goes. Deleted with the person. */
export const dismissedTips = sqliteTable(
	"dismissed_tips",
	{
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		tip: text("tip").notNull(),
		dismissedAt: integer("dismissed_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [primaryKey({ columns: [table.userId, table.tip] })],
);
