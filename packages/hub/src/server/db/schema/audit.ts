import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { AuditAction, AuditValue } from "../../../shared/audit.js";
import { user } from "./auth.js";
import { projects } from "./projects.js";

/**
 * The audit (spec §5.1, §11.4): one row per sensitive action, never edited. `actor_id` null with `actor_name` kept is
 * a former member, both null the hub itself (System); the project's name is copied into `data_json` (`projectName`),
 * so an entry still reads once the person or the project is deleted. `data_json` never holds a password, token, URL,
 * secret, typed e-mail or description (`recordAudit()` refuses those keys).
 */
export const auditLog = sqliteTable(
	"audit_log",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		at: integer("at", { mode: "timestamp_ms" }).notNull(),
		actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
		actorName: text("actor_name"),
		action: text("action").$type<AuditAction>().notNull(),
		projectId: integer("project_id").references(() => projects.id, { onDelete: "set null" }),
		targetKind: text("target_kind"),
		targetId: text("target_id"),
		data: text("data_json", { mode: "json" }).$type<Record<string, AuditValue>>().notNull(),
	},
	(table) => [
		index("audit_at_idx").on(table.at, table.id),
		index("audit_actor_idx").on(table.actorId),
		index("audit_project_idx").on(table.projectId),
		index("audit_action_idx").on(table.action),
	],
);
