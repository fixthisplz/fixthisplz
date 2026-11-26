import { and, asc, eq, max, sql } from "drizzle-orm";
import { MAX_PRIORITIES, MAX_STATUSES } from "../shared/limits.js";
import type { ProjectColor } from "../shared/project-colors.js";
import type { Priority, Status } from "../shared/reports.js";
import type { HubDatabase } from "./db/database.js";
import { priorities, reportActivity, reports, statuses } from "./db/schema/index.js";
import { projectPriorities, projectStatuses } from "./reports.js";

/** The longest key `keyFromLabel()` makes, as in the plugin. */
const KEY_LENGTH = 20;

/**
 * The key of a new status or priority (spec §5.2), made once from its label and never changed: lowercase latin
 * letters, digits and underscores, accents removed, at most 20 characters; `fallback` when nothing is left of the
 * label; numbered `_2`, `_3`… until it is not one of `taken`.
 */
export function keyFromLabel(label: string, taken: Set<string>, fallback: string): string {
	const slug = (text: string, length: number) =>
		text
			.normalize("NFD")
			.replace(/\p{M}/gu, "")
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "_")
			.replace(/^_+/, "")
			.slice(0, length)
			.replace(/_+$/, "");
	const base = slug(label, KEY_LENGTH) || fallback;
	let key = base;
	for (let number = 2; taken.has(key); number++) {
		const suffix = `_${number}`;
		key = `${slug(base, KEY_LENGTH - suffix.length)}${suffix}`;
	}
	return key;
}

/** What a project's statuses start with (spec §5.2): the plugin's, `fixed` resolved; labels are the dashboard's. */
export const DEFAULT_STATUSES = [
	{ key: "new", color: "purple", isDone: false, isLocked: true, isResolved: false },
	{ key: "seen", color: "grey", isDone: false, isLocked: true, isResolved: false },
	{ key: "confirmed", color: "orange", isDone: false, isLocked: false, isResolved: false },
	{ key: "in_progress", color: "purple", isDone: false, isLocked: false, isResolved: false },
	{ key: "fixed", color: "green", isDone: true, isLocked: false, isResolved: true },
	{ key: "wont_fix", color: "grey", isDone: true, isLocked: false, isResolved: false },
	{ key: "duplicate", color: "grey", isDone: true, isLocked: false, isResolved: false },
] as const satisfies Omit<Status, "projectId" | "label" | "position">[];

/** What a project's priorities start with (spec §5.2): the plugin's, `normal` the default. */
export const DEFAULT_PRIORITIES = [
	{ key: "low", color: "grey", isDefault: false },
	{ key: "normal", color: "grey", isDefault: true },
	{ key: "high", color: "orange", isDefault: false },
	{ key: "critical", color: "red", isDefault: false },
] as const satisfies Omit<Priority, "projectId" | "label" | "position">[];

/** Gives a new project `DEFAULT_STATUSES` and `DEFAULT_PRIORITIES`, in their order. */
export function seedTracker(db: HubDatabase, projectId: number): void {
	db.insert(statuses)
		.values(DEFAULT_STATUSES.map((entry, position) => ({ ...entry, projectId, position })))
		.run();
	db.insert(priorities)
		.values(DEFAULT_PRIORITIES.map((entry, position) => ({ ...entry, projectId, position })))
		.run();
}

/** What a new status or priority starts with; its key comes from the label. */
interface NewEntry {
	/** Trimmed, at most `MAX_TRACKER_LABEL` characters. */
	label: string;
	color: ProjectColor;
}

/** What `changeStatus()` and `changePriority()` may change; a null label gives back the dashboard's name. */
interface EntryChanges {
	label?: string | null;
	color?: ProjectColor;
}

// The position after the last entry of a project's list.
type Table = typeof statuses | typeof priorities;
function nextPosition(db: HubDatabase, table: Table, projectId: number): number {
	const last = db
		.select({ position: max(table.position) })
		.from(table)
		.where(eq(table.projectId, projectId))
		.get()?.position;
	return last === null || last === undefined ? 0 : last + 1;
}

const keysOf = (entries: { key: string }[]) => new Set(entries.map((entry) => entry.key));

// Whether `keys` names every entry once, in any order.
function isEveryKeyOnce(entries: { key: string }[], keys: string[]): boolean {
	const all = keysOf(entries);
	return keys.length === all.size && new Set(keys).size === keys.length && keys.every((key) => all.has(key));
}

const statusOf = (projectId: number, key: string) => and(eq(statuses.projectId, projectId), eq(statuses.key, key));
const priorityOf = (projectId: number, key: string) =>
	and(eq(priorities.projectId, projectId), eq(priorities.key, key));
const reportsIn = (projectId: number, status: string) =>
	and(eq(reports.projectId, projectId), eq(reports.status, status));

// The resolved status is unique in its project (a partial index): unset it before setting another.
function clearResolved(db: HubDatabase, projectId: number): void {
	db.update(statuses)
		.set({ isResolved: false })
		.where(and(eq(statuses.projectId, projectId), eq(statuses.isResolved, true)))
		.run();
}

// A status's reports follow its done flag: dated done when it becomes done, undated when it stops being done.
function followDone(db: HubDatabase, projectId: number, key: string, isDone: boolean): void {
	const doneAt = isDone ? sql`coalesce(${reports.doneAt}, ${Date.now()})` : null;
	db.update(reports).set({ doneAt }).where(reportsIn(projectId, key)).run();
}

/**
 * Adds a status after the project's last one, or answers `"limit"` when the project has `MAX_STATUSES` already. Made
 * resolved, it counts as done and takes the flag from the previous resolved status.
 */
export function createStatus(
	db: HubDatabase,
	projectId: number,
	entry: NewEntry & { isDone: boolean; isResolved: boolean },
): Status | "limit" {
	return db.transaction(() => {
		const existing = projectStatuses(db, projectId);
		if (existing.length >= MAX_STATUSES) return "limit";
		const key = keyFromLabel(entry.label, keysOf(existing), "status");
		if (entry.isResolved) clearResolved(db, projectId);
		return db
			.insert(statuses)
			.values({
				...entry,
				isDone: entry.isDone || entry.isResolved,
				projectId,
				key,
				position: nextPosition(db, statuses, projectId),
				isLocked: false,
			})
			.returning()
			.get();
	});
}

/**
 * Changes a status's label, colour and done flag, or makes it the project's resolved one (which makes it done). A
 * locked status is never done nor resolved (`"locked"`); the resolved one stays done (`"resolved"`). Its reports follow
 * the done flag: they are dated done when it becomes done, and lose the date when it stops being done; their status
 * itself does not change, so no history entry is written.
 */
export function changeStatus(
	db: HubDatabase,
	projectId: number,
	key: string,
	changes: EntryChanges & { isDone?: boolean; isResolved?: true },
): Status | "unknown" | "locked" | "resolved" {
	return db.transaction(() => {
		const current = db.select().from(statuses).where(statusOf(projectId, key)).get();
		if (!current) return "unknown";
		if (current.isLocked && (changes.isDone || changes.isResolved)) return "locked";
		if ((current.isResolved || changes.isResolved) && changes.isDone === false) return "resolved";
		const isDone = changes.isResolved ? true : changes.isDone;
		if (isDone !== undefined) followDone(db, projectId, key, isDone);
		if (changes.isResolved) clearResolved(db, projectId);
		return db
			.update(statuses)
			.set({ ...changes, ...(isDone !== undefined && { isDone }) })
			.where(statusOf(projectId, key))
			.returning()
			.get();
	});
}

/** Puts a project's statuses in the order of `keys`, which names each of them once (else `"order"`), and answers them. */
export function reorderStatuses(db: HubDatabase, projectId: number, keys: string[]): Status[] | "order" {
	return db.transaction(() => {
		if (!isEveryKeyOnce(projectStatuses(db, projectId), keys)) return "order";
		keys.forEach((key, position) => {
			db.update(statuses).set({ position }).where(statusOf(projectId, key)).run();
		});
		return projectStatuses(db, projectId);
	});
}

/**
 * Deletes a status after moving its reports to `moveTo`, another status of the project (else `"move_to"`), as
 * `changeReport()` would by `userId`: each moved report gets a history entry, a new status date, and its done date
 * follows `moveTo`. A locked status stays (`"locked"`). The resolved one needs `newResolved`, another status that is
 * not locked, which becomes resolved and done; any other refuses it (`"new_resolved"`), so there is always exactly one.
 */
export function deleteStatus(
	db: HubDatabase,
	projectId: number,
	key: string,
	{ moveTo, newResolved }: { moveTo: string; newResolved?: string },
	userId: string,
): "unknown" | "locked" | "move_to" | "new_resolved" | undefined {
	return db.transaction(() => {
		const existing = projectStatuses(db, projectId);
		const current = existing.find((entry) => entry.key === key);
		if (!current) return "unknown";
		if (current.isLocked) return "locked";
		const others = existing.filter((entry) => entry.key !== key);
		const target = others.find((entry) => entry.key === moveTo);
		if (!target) return "move_to";
		const heir = others.find((entry) => entry.key === newResolved && !entry.isLocked);
		if (current.isResolved ? !heir : newResolved !== undefined) return "new_resolved";
		const now = Date.now();
		recordMoves(db, projectId, "status", key, moveTo, userId, now);
		db.update(reports)
			.set({
				status: moveTo,
				statusChangedAt: new Date(now),
				seenAt: sql`coalesce(${reports.seenAt}, ${now})`,
				doneAt: target.isDone ? sql`coalesce(${reports.doneAt}, ${now})` : null,
			})
			.where(reportsIn(projectId, key))
			.run();
		db.delete(statuses).where(statusOf(projectId, key)).run();
		if (heir) {
			followDone(db, projectId, heir.key, true);
			db.update(statuses).set({ isDone: true, isResolved: true }).where(statusOf(projectId, heir.key)).run();
		}
		return undefined;
	});
}

/**
 * Adds a priority after the project's last one, or answers `"limit"` when it has `MAX_PRIORITIES` already; made the
 * default, it takes the place of the previous one.
 */
export function createPriority(
	db: HubDatabase,
	projectId: number,
	entry: NewEntry & { isDefault: boolean },
): Priority | "limit" {
	return db.transaction(() => {
		const existing = projectPriorities(db, projectId);
		if (existing.length >= MAX_PRIORITIES) return "limit";
		const key = keyFromLabel(entry.label, keysOf(existing), "priority");
		if (entry.isDefault) clearDefault(db, projectId);
		return db
			.insert(priorities)
			.values({ ...entry, projectId, key, position: nextPosition(db, priorities, projectId) })
			.returning()
			.get();
	});
}

/** Changes a priority's label and colour, and makes it the project's default (the previous one stops being it). */
export function changePriority(
	db: HubDatabase,
	projectId: number,
	key: string,
	changes: EntryChanges & { isDefault?: true },
): Priority | "unknown" {
	return db.transaction(() => {
		if (!db.select().from(priorities).where(priorityOf(projectId, key)).get()) return "unknown";
		if (changes.isDefault) clearDefault(db, projectId);
		return db.update(priorities).set(changes).where(priorityOf(projectId, key)).returning().get();
	});
}

/** Puts a project's priorities in the order of `keys`, which names each once (else `"order"`), and answers them. */
export function reorderPriorities(db: HubDatabase, projectId: number, keys: string[]): Priority[] | "order" {
	return db.transaction(() => {
		if (!isEveryKeyOnce(projectPriorities(db, projectId), keys)) return "order";
		keys.forEach((key, position) => {
			db.update(priorities).set({ position }).where(priorityOf(projectId, key)).run();
		});
		return projectPriorities(db, projectId);
	});
}

/**
 * Deletes a priority after moving its reports to `moveTo` (another priority of the project, else `"move_to"`), each
 * with a history entry by `userId`. The default one needs `newDefault`, another priority that becomes the default; any
 * other refuses it (`"new_default"`), so there is always exactly one default.
 */
export function deletePriority(
	db: HubDatabase,
	projectId: number,
	key: string,
	{ moveTo, newDefault }: { moveTo: string; newDefault?: string },
	userId: string,
): "unknown" | "move_to" | "new_default" | undefined {
	return db.transaction(() => {
		const existing = projectPriorities(db, projectId);
		const current = existing.find((entry) => entry.key === key);
		if (!current) return "unknown";
		const others = keysOf(existing.filter((entry) => entry.key !== key));
		if (!others.has(moveTo)) return "move_to";
		if (current.isDefault ? newDefault === undefined || !others.has(newDefault) : newDefault !== undefined) {
			return "new_default";
		}
		recordMoves(db, projectId, "priority", key, moveTo, userId, Date.now());
		db.update(reports)
			.set({ priority: moveTo })
			.where(and(eq(reports.projectId, projectId), eq(reports.priority, key)))
			.run();
		db.delete(priorities).where(priorityOf(projectId, key)).run();
		if (newDefault !== undefined) {
			db.update(priorities).set({ isDefault: true }).where(priorityOf(projectId, newDefault)).run();
		}
		return undefined;
	});
}

// The default is unique in its project (a partial index): unset it before setting another.
function clearDefault(db: HubDatabase, projectId: number): void {
	db.update(priorities)
		.set({ isDefault: false })
		.where(and(eq(priorities.projectId, projectId), eq(priorities.isDefault, true)))
		.run();
}

// One history entry per report of the project moved off a deleted status or priority, as the plugin writes them.
function recordMoves(
	db: HubDatabase,
	projectId: number,
	kind: "status" | "priority",
	from: string,
	to: string,
	userId: string,
	at: number,
): void {
	const column = kind === "status" ? reports.status : reports.priority;
	db.insert(reportActivity)
		.select(
			db
				.select({
					id: sql<number>`null`.as("id"),
					reportId: reports.id,
					at: sql<number>`${at}`.as("at"),
					userId: sql<string>`${userId}`.as("user_id"),
					kind: sql<string>`${kind}`.as("kind"),
					fromValue: column,
					toValue: sql<string>`${to}`.as("to_value"),
					body: sql<null>`null`.as("body"),
					editedAt: sql<null>`null`.as("edited_at"),
				})
				.from(reports)
				.where(and(eq(reports.projectId, projectId), eq(column, from)))
				.orderBy(asc(reports.id)),
		)
		.run();
}
