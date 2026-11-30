import { and, desc, eq, gte, inArray, isNull, lt, or, type SQL } from "drizzle-orm";
import {
	type AuditAction,
	type AuditEntry,
	type AuditFilters,
	type AuditPage,
	type AuditValue,
	auditActionGroups,
	auditGroupOf,
	SYSTEM_ACTOR,
} from "../shared/audit.js";
import type { HubDatabase } from "./db/database.js";
import { auditLog, projects, user } from "./db/schema/index.js";
import { currentVia } from "./http/request-context.js";

/** The keys an entry's values never take, at any depth: what they would hold must not be kept (spec §11.4). */
export const FORBIDDEN_AUDIT_KEYS = ["password", "token", "url", "secret", "email", "description"] as const;

/** The entries of one page of Settings → Audit. */
export const AUDIT_PAGE_SIZE = 50;

/** One action to record: who (a user id, or null for the hub itself), the project and the target it is about. */
export interface AuditRecord {
	actor: string | null;
	action: AuditAction;
	projectId?: number;
	target?: { kind: string; id: string | number };
	data?: Record<string, AuditValue>;
}

/** Drizzle's transaction, or the database itself. */
type Writer = Pick<HubDatabase, "insert" | "select">;

function refuseSecrets(value: AuditValue): void {
	if (value === null || typeof value !== "object") return;
	if (Array.isArray(value)) {
		for (const item of value) refuseSecrets(item);
		return;
	}
	for (const [key, inner] of Object.entries(value)) {
		if ((FORBIDDEN_AUDIT_KEYS as readonly string[]).includes(key)) {
			throw new Error(`An audit entry never keeps a "${key}"`);
		}
		refuseSecrets(inner);
	}
}

/**
 * Records one action, in the caller's transaction (as `enqueue()`), so it exists only if the change is committed.
 * The actor's name and the project's name are copied as they are now. A value under a key of `FORBIDDEN_AUDIT_KEYS`
 * throws: it is a programming error. Within a request made with an API key, the entry names the key (`via`).
 */
export function recordAudit(tx: Writer, record: AuditRecord, now = new Date()): void {
	refuseSecrets(record.data ?? {});
	const via = currentVia();
	const data = via ? { ...record.data, via } : (record.data ?? {});
	const actorName =
		record.actor === null
			? null
			: (tx.select({ name: user.name }).from(user).where(eq(user.id, record.actor)).get()?.name ?? null);
	const projectName =
		record.projectId === undefined
			? undefined
			: tx.select({ name: projects.name }).from(projects).where(eq(projects.id, record.projectId)).get()?.name;
	tx.insert(auditLog)
		.values({
			at: now,
			actorId: record.actor,
			actorName,
			action: record.action,
			projectId: record.projectId,
			targetKind: record.target?.kind,
			targetId: record.target === undefined ? undefined : String(record.target.id),
			data: projectName === undefined ? data : { ...data, projectName },
		})
		.run();
}

type AuditRow = typeof auditLog.$inferSelect;

function describeEntry(row: AuditRow): AuditEntry {
	const { projectName, ...data } = row.data;
	return {
		id: row.id,
		at: row.at.toISOString(),
		actor: row.actorId === null && row.actorName === null ? null : { id: row.actorId, name: row.actorName },
		action: row.action,
		group: auditGroupOf(row.action),
		project: typeof projectName === "string" ? { id: row.projectId, name: projectName } : null,
		target: row.targetKind === null || row.targetId === null ? null : { kind: row.targetKind, id: row.targetId },
		data,
	};
}

/** A page of the audit, newest first (`(at, id)` descending), filtered; `next` the cursor `<at>.<id>` of the next. */
export function listAudit(db: HubDatabase, filters: AuditFilters): AuditPage {
	const where: (SQL | undefined)[] = [];
	if (filters.group) where.push(inArray(auditLog.action, [...auditActionGroups[filters.group]]));
	if (filters.actorId === SYSTEM_ACTOR) where.push(and(isNull(auditLog.actorId), isNull(auditLog.actorName)));
	else if (filters.actorId) where.push(eq(auditLog.actorId, filters.actorId));
	if (filters.projectId) where.push(eq(auditLog.projectId, filters.projectId));
	if (filters.from) where.push(gte(auditLog.at, new Date(filters.from)));
	if (filters.to) where.push(lt(auditLog.at, new Date(filters.to)));
	if (filters.cursor) {
		const [at, id] = filters.cursor.split(".").map(Number) as [number, number];
		where.push(or(lt(auditLog.at, new Date(at)), and(eq(auditLog.at, new Date(at)), lt(auditLog.id, id))));
	}
	const rows = db
		.select()
		.from(auditLog)
		.where(and(...where))
		.orderBy(desc(auditLog.at), desc(auditLog.id))
		.limit(AUDIT_PAGE_SIZE + 1)
		.all();
	const page = rows.slice(0, AUDIT_PAGE_SIZE);
	const last = page.at(-1);
	return {
		entries: page.map(describeEntry),
		next: rows.length > AUDIT_PAGE_SIZE && last ? `${last.at.getTime()}.${last.id}` : null,
	};
}
