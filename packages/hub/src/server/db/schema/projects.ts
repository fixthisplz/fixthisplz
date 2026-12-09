import { DEFAULT_MASKED_PARAMS } from "@fixthisplz/schema";
import { sql } from "drizzle-orm";
import { check, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { projectColors } from "../../../shared/project-colors.js";
import type { StoredWidgetDisplay } from "../../../shared/widget-display.js";

/**
 * One site or app (spec §8). The previous public key keeps working until its expiry after a replacement; both are
 * set or both are empty. Ids are never reused (AUTOINCREMENT), so an id kept elsewhere never points at a newer project.
 * The masking setting (on by default, with the suggested words) is what the widget applies before sending and the hub
 * again on reception; no CHECK on it (SQLite cannot add one without rebuilding the table): `maskingSchema` validates.
 * `widgetDisplay` holds only the display and appearance values the admin set, NULL for all defaults
 * (`widgetDisplayPatchSchema` validates).
 */
export const projects = sqliteTable(
	"projects",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		name: text("name").notNull(),
		color: text("color", { enum: projectColors }).notNull(),
		publicKey: text("public_key").notNull().unique(),
		previousPublicKey: text("previous_public_key").unique(),
		previousKeyExpiresAt: integer("previous_key_expires_at", { mode: "timestamp_ms" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
		maskingEnabled: integer("masking_enabled", { mode: "boolean" }).default(true).notNull(),
		maskedParams: text("masked_params", { mode: "json" })
			.$type<string[]>()
			.default([...DEFAULT_MASKED_PARAMS])
			.notNull(),
		widgetDisplay: text("widget_display", { mode: "json" }).$type<StoredWidgetDisplay>(),
	},
	(table) => [
		check(
			"projects_previous_key_check",
			sql`(${table.previousPublicKey} is null) = (${table.previousKeyExpiresAt} is null)`,
		),
	],
);

/** The addresses (`scheme://host[:port]`) a project's widget may send reports from; deleted with the project. */
export const projectOrigins = sqliteTable(
	"project_origins",
	{
		projectId: integer("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		origin: text("origin").notNull(),
	},
	(table) => [primaryKey({ columns: [table.projectId, table.origin] })],
);
