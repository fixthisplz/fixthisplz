import type { ReportContext } from "@fixthisplz/schema";
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { projectColors } from "../../../shared/project-colors.js";
import { reportActivityKinds } from "../../../shared/reports.js";
import { user } from "./auth.js";
import { projects } from "./projects.js";

const COLORS = sql.raw(`(${projectColors.map((color) => `'${color}'`).join(", ")})`);

/**
 * The hub-wide statuses, in board order (spec §5.2), seeded by the migration with the plugin's. A null label shows
 * the dashboard's own name for the key, in the dashboard's language. Locked statuses (`new`, `seen`) are never done.
 */
export const statuses = sqliteTable(
	"statuses",
	{
		key: text("key").primaryKey(),
		label: text("label"),
		color: text("color", { enum: projectColors }).notNull(),
		position: integer("position").notNull(),
		isDone: integer("is_done", { mode: "boolean" }).notNull(),
		isLocked: integer("is_locked", { mode: "boolean" }).notNull(),
	},
	(table) => [
		check("statuses_color_check", sql`${table.color} in ${COLORS}`),
		check("statuses_locked_check", sql`not (${table.isLocked} and ${table.isDone})`),
	],
);

/** The hub-wide priorities, lowest first (spec §5.2), seeded with the plugin's; exactly one is the default. */
export const priorities = sqliteTable(
	"priorities",
	{
		key: text("key").primaryKey(),
		label: text("label"),
		color: text("color", { enum: projectColors }).notNull(),
		position: integer("position").notNull(),
		isDefault: integer("is_default", { mode: "boolean" }).notNull(),
	},
	(table) => [
		check("priorities_color_check", sql`${table.color} in ${COLORS}`),
		uniqueIndex("priorities_default_unique").on(table.isDefault).where(sql`${table.isDefault}`),
	],
);

/**
 * A report (spec §5.1), numbered per project. Ids are never reused (AUTOINCREMENT): the screenshot file is named
 * after it. The reporter's e-mail is stored only encrypted, with its keyed hash (`reporterEmailCrypto()`). A status or
 * priority in use cannot be deleted; the reports move to another first.
 */
export const reports = sqliteTable(
	"reports",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		projectId: integer("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		number: integer("number").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		description: text("description").notNull(),
		/** `context.url`, kept apart for lists. */
		pageUrl: text("page_url").notNull(),
		context: text("context_json", { mode: "json" }).$type<ReportContext>().notNull(),
		hasScreenshot: integer("has_screenshot", { mode: "boolean" }).default(false).notNull(),
		reporterEmailEnc: text("reporter_email_enc"),
		reporterEmailHash: text("reporter_email_hash"),
		status: text("status")
			.default("new")
			.notNull()
			.references(() => statuses.key),
		/** No SQL default: the insert sets the priority marked `isDefault` at that time. */
		priority: text("priority")
			.notNull()
			.references(() => priorities.key),
		assigneeId: text("assignee_id").references(() => user.id, { onDelete: "set null" }),
		seenAt: integer("seen_at", { mode: "timestamp_ms" }),
		statusChangedAt: integer("status_changed_at", { mode: "timestamp_ms" }),
		doneAt: integer("done_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		uniqueIndex("reports_project_number_unique").on(table.projectId, table.number),
		index("reports_project_status_created_idx").on(table.projectId, table.status, table.createdAt),
		index("reports_project_created_idx").on(table.projectId, table.createdAt),
		index("reports_status_created_idx").on(table.status, table.createdAt),
		index("reports_created_idx").on(table.createdAt),
		index("reports_priority_idx").on(table.priority),
		index("reports_assignee_idx").on(table.assigneeId),
		index("reports_reporter_email_hash_idx").on(table.reporterEmailHash),
		check("reports_number_check", sql`${table.number} > 0`),
		check(
			"reports_reporter_email_check",
			sql`(${table.reporterEmailEnc} is null) = (${table.reporterEmailHash} is null)`,
		),
	],
);

/** What happened to a report, oldest first; deleted with it. The author may be deleted later: the entry stays. */
export const reportActivity = sqliteTable(
	"report_activity",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		reportId: integer("report_id")
			.notNull()
			.references(() => reports.id, { onDelete: "cascade" }),
		at: integer("at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
		kind: text("kind", { enum: reportActivityKinds }).notNull(),
		fromValue: text("from_value"),
		toValue: text("to_value"),
		body: text("body"),
	},
	(table) => [
		index("report_activity_report_idx").on(table.reportId, table.at),
		index("report_activity_user_idx").on(table.userId),
		check(
			"report_activity_kind_check",
			sql`${table.kind} in ${sql.raw(`(${reportActivityKinds.map((kind) => `'${kind}'`).join(", ")})`)}`,
		),
	],
);
