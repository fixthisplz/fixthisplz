import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { accessLevels, type MemberAccess } from "../../../shared/access.js";
import { user } from "./auth.js";
import { projects } from "./projects.js";

const LEVELS = sql.raw("('none', 'read', 'write')");

/**
 * A member's rights (spec §6.3): one row with no project (every project), or one row per chosen project. The partial
 * unique indexes refuse a second row of either kind; `replaceMemberAccess()` refuses mixing them by replacing them all.
 */
export const memberAccess = sqliteTable(
	"member_access",
	{
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		projectId: integer("project_id").references(() => projects.id, { onDelete: "cascade" }),
		reports: text("reports", { enum: accessLevels }).notNull(),
		settings: text("settings", { enum: accessLevels }).notNull(),
		notifications: text("notifications", { enum: accessLevels }).notNull(),
	},
	(table) => [
		uniqueIndex("member_access_every_project_unique").on(table.userId).where(sql`${table.projectId} is null`),
		uniqueIndex("member_access_project_unique")
			.on(table.userId, table.projectId)
			.where(sql`${table.projectId} is not null`),
		index("member_access_project_idx").on(table.projectId),
		check(
			"member_access_levels_check",
			sql`${table.reports} in ${LEVELS} and ${table.settings} in ${LEVELS} and ${table.notifications} in ${LEVELS}`,
		),
	],
);

/**
 * An invitation (spec §6.4): only the hash of its token is stored. Resending replaces the hash and the expiry;
 * cancelling sets `cancelledAt`. A member's invitation carries their access, an admin's none. One open invitation per
 * e-mail. The author may be deleted later; the invitation stays.
 */
export const invitations = sqliteTable(
	"invitations",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		email: text("email").notNull(),
		role: text("role", { enum: ["admin", "member"] }).notNull(),
		access: text("access_json", { mode: "json" }).$type<MemberAccess>(),
		tokenHash: text("token_hash").notNull().unique(),
		invitedBy: text("invited_by").references(() => user.id, { onDelete: "set null" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
		cancelledAt: integer("cancelled_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		check("invitations_role_check", sql`${table.role} in ('admin', 'member')`),
		check("invitations_access_check", sql`(${table.role} = 'member') = (${table.access} is not null)`),
		uniqueIndex("invitations_open_email_unique")
			.on(table.email)
			.where(sql`${table.acceptedAt} is null and ${table.cancelledAt} is null`),
	],
);
