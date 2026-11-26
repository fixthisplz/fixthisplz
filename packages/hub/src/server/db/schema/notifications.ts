import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { type HubNotificationData, hubNotificationKinds } from "../../../shared/hub-notifications.js";
import { user } from "./auth.js";
import { projects } from "./projects.js";
import { reportActivity, reports } from "./reports.js";

/**
 * Who wants which notifications, by e-mail (`on_*`) and in the hub (`hub_on_*`) (spec §5.1, §10.1, §10.2): one
 * hub-wide row (`project_id` null), where `on_new` null means the role's default (admins on, members off) and
 * `hub_on_new` null means on; and one row per project overriding "new reports" there, each channel on its own (null:
 * follow), its other columns at their defaults. No row: every default. Deleted with the person or the project.
 */
export const notificationPrefs = sqliteTable(
	"notification_prefs",
	{
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		projectId: integer("project_id").references(() => projects.id, { onDelete: "cascade" }),
		onNew: integer("on_new", { mode: "boolean" }),
		onAssigned: integer("on_assigned", { mode: "boolean" }).notNull().default(true),
		onMentioned: integer("on_mentioned", { mode: "boolean" }).notNull().default(true),
		onStatusChanged: integer("on_status_changed", { mode: "boolean" }).notNull().default(false),
		hubOnNew: integer("hub_on_new", { mode: "boolean" }),
		hubOnAssigned: integer("hub_on_assigned", { mode: "boolean" }).notNull().default(true),
		hubOnMentioned: integer("hub_on_mentioned", { mode: "boolean" }).notNull().default(true),
		hubOnStatusChanged: integer("hub_on_status_changed", { mode: "boolean" }).notNull().default(true),
	},
	(table) => [
		uniqueIndex("notification_prefs_hub_unique").on(table.userId).where(sql`${table.projectId} is null`),
		uniqueIndex("notification_prefs_project_unique")
			.on(table.userId, table.projectId)
			.where(sql`${table.projectId} is not null`),
		index("notification_prefs_project_idx").on(table.projectId),
	],
);

/**
 * The bell's notifications (spec §5.1, §10.2): one per person and event (`notifications_event_unique`, so a fan-out run
 * again adds none twice). `report_id` the report of an event about one (null for a bulk change), `activity_id` the note
 * of a mention, both deleted with what they point at; `data_json` what the text needs as it was, never a description
 * or reporter data. Deleted with the person or the project; the actor's deletion keeps them ("Former member").
 */
export const notifications = sqliteTable(
	"notifications",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		kind: text("kind", { enum: hubNotificationKinds }).notNull(),
		projectId: integer("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		reportId: integer("report_id").references(() => reports.id, { onDelete: "cascade" }),
		activityId: integer("activity_id").references(() => reportActivity.id, { onDelete: "cascade" }),
		eventId: text("event_id").notNull(),
		actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
		data: text("data_json", { mode: "json" }).$type<HubNotificationData>().notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
		readAt: integer("read_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		check("notifications_kind_check", sql`${table.kind} in ('assigned', 'mentioned', 'new_report', 'status_changed')`),
		uniqueIndex("notifications_event_unique").on(table.userId, table.eventId),
		index("notifications_user_idx").on(table.userId, table.id),
		index("notifications_unread_idx").on(table.userId).where(sql`${table.readAt} is null`),
		index("notifications_project_idx").on(table.projectId),
	],
);
