import type { ReportContext } from "@fixthisplz/schema";
import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { projectColors } from "../../../shared/project-colors.js";
import { reportActivityKinds } from "../../../shared/reports.js";
import { user } from "./auth.js";
import { projects } from "./projects.js";

const COLORS = sql.raw(`(${projectColors.map((color) => `'${color}'`).join(", ")})`);

/**
 * Each project's statuses, in board order (spec §5.2); a new project gets `DEFAULT_STATUSES`. A null label shows the
 * dashboard's own name for the key, in the dashboard's language. Locked statuses (`new`, `seen`) are never done nor
 * resolved. Exactly one status per project is resolved, always a done one: the index keeps at most one, the tracker's
 * code at least one.
 */
export const statuses = sqliteTable(
	"statuses",
	{
		projectId: integer("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		key: text("key").notNull(),
		label: text("label"),
		color: text("color", { enum: projectColors }).notNull(),
		position: integer("position").notNull(),
		isDone: integer("is_done", { mode: "boolean" }).notNull(),
		isLocked: integer("is_locked", { mode: "boolean" }).notNull(),
		isResolved: integer("is_resolved", { mode: "boolean" }).default(false).notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.projectId, table.key] }),
		uniqueIndex("statuses_resolved_unique").on(table.projectId).where(sql`${table.isResolved}`),
		check("statuses_color_check", sql`${table.color} in ${COLORS}`),
		check("statuses_locked_check", sql`not (${table.isLocked} and ${table.isDone})`),
		check("statuses_locked_resolved_check", sql`not (${table.isLocked} and ${table.isResolved})`),
		check("statuses_resolved_done_check", sql`not ${table.isResolved} or ${table.isDone}`),
	],
);

/** Each project's priorities, lowest first (spec §5.2); a new project gets `DEFAULT_PRIORITIES`. Exactly one is the default. */
export const priorities = sqliteTable(
	"priorities",
	{
		projectId: integer("project_id")
			.notNull()
			.references(() => projects.id, { onDelete: "cascade" }),
		key: text("key").notNull(),
		label: text("label"),
		color: text("color", { enum: projectColors }).notNull(),
		position: integer("position").notNull(),
		isDefault: integer("is_default", { mode: "boolean" }).notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.projectId, table.key] }),
		uniqueIndex("priorities_default_unique").on(table.projectId).where(sql`${table.isDefault}`),
		check("priorities_color_check", sql`${table.color} in ${COLORS}`),
	],
);

/**
 * A report (spec §5.1), numbered per project. Ids are never reused (AUTOINCREMENT): the screenshot file is named
 * after it. The reporter's e-mail is stored only encrypted, with its keyed hash (`reporterEmailCrypto()`). A status or
 * priority in use cannot be deleted; the reports move to another first. Its status and priority are keys of its own
 * project's lists.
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
		status: text("status").default("new").notNull(),
		/** No SQL default: the insert sets the project's priority marked `isDefault` at that time. */
		priority: text("priority").notNull(),
		assigneeId: text("assignee_id").references(() => user.id, { onDelete: "set null" }),
		seenAt: integer("seen_at", { mode: "timestamp_ms" }),
		statusChangedAt: integer("status_changed_at", { mode: "timestamp_ms" }),
		doneAt: integer("done_at", { mode: "timestamp_ms" }),
		/** Its place in its board column (one project, one status), smallest first; the id breaks ties. */
		boardPosition: integer("board_position").default(0).notNull(),
		/** When retention, an erasure or the forget mode removed the screenshot, so the report page tells why (spec §5.1). */
		screenshotRemovedAt: integer("screenshot_removed_at", { mode: "timestamp_ms" }),
		/** When retention, an erasure or the forget mode removed the reporter's e-mail. */
		reporterEmailRemovedAt: integer("reporter_email_removed_at", { mode: "timestamp_ms" }),
		/** When an erasure anonymised the report (spec §11.3). */
		anonymisedAt: integer("anonymised_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		foreignKey({
			columns: [table.projectId, table.status],
			foreignColumns: [statuses.projectId, statuses.key],
		}),
		foreignKey({
			columns: [table.projectId, table.priority],
			foreignColumns: [priorities.projectId, priorities.key],
		}),
		uniqueIndex("reports_project_number_unique").on(table.projectId, table.number),
		index("reports_project_status_created_idx").on(table.projectId, table.status, table.createdAt),
		index("reports_project_created_idx").on(table.projectId, table.createdAt),
		index("reports_status_created_idx").on(table.status, table.createdAt),
		index("reports_created_idx").on(table.createdAt),
		index("reports_priority_idx").on(table.projectId, table.priority),
		index("reports_board_idx").on(table.projectId, table.status, table.boardPosition),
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
		/** When a note was last edited; null when never. */
		editedAt: integer("edited_at", { mode: "timestamp_ms" }),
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

/** The people a note mentions (spec §5.1); deleted with the note or the person. */
export const noteMentions = sqliteTable(
	"note_mentions",
	{
		activityId: integer("activity_id")
			.notNull()
			.references(() => reportActivity.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.activityId, table.userId] }),
		index("note_mentions_user_idx").on(table.userId),
	],
);
