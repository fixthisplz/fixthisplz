import { eq, inArray, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { AccessArea, AccessLevel, MemberAccess, Rights } from "../shared/access.js";
import type { HubDatabase } from "./db/database.js";
import { memberAccess, user } from "./db/schema/index.js";

/** One of a member's `member_access` rows: `projectId` null means every project. */
export interface AccessGrant {
	projectId: number | null;
	rights: Rights;
}

/** Who is asking, as `can()` needs it: read again on every request, so a change of rights applies at once. */
export interface Actor {
	id: string;
	role: "admin" | "member";
	access: AccessGrant[];
}

/** The level a check needs; `"none"` would always be met. */
export type RequiredLevel = Exclude<AccessLevel, "none">;

const EVERYTHING: Rights = { reports: "write", settings: "write", notifications: "write" };
const RANK: Record<AccessLevel, number> = { none: 0, read: 1, write: 2 };

/** Reads a user's role and access rows; undefined for an unknown user. */
export function loadActor(db: HubDatabase, userId: string): Actor | undefined {
	const row = db.select({ role: user.role }).from(user).where(eq(user.id, userId)).get();
	if (!row) return undefined;
	const access = db
		.select({
			projectId: memberAccess.projectId,
			reports: memberAccess.reports,
			settings: memberAccess.settings,
			notifications: memberAccess.notifications,
		})
		.from(memberAccess)
		.where(eq(memberAccess.userId, userId))
		.all()
		.map(({ projectId, ...rights }) => ({ projectId, rights }));
	return { id: userId, role: row.role, access };
}

// The rights held on a project; `null` asks for the rights valid on every project, also those created later.
function rightsOn(actor: Actor, projectId: number | null): Rights | undefined {
	if (actor.role === "admin") return EVERYTHING;
	return actor.access.find((grant) => grant.projectId === null || grant.projectId === projectId)?.rights;
}

function reaches(rights: Rights | undefined, area: AccessArea | "any", level: RequiredLevel): boolean {
	if (!rights) return false;
	const levels = area === "any" ? Object.values(rights) : [rights[area]];
	return levels.some((held) => RANK[held] >= RANK[level]);
}

/**
 * The only decision on a project's rights (spec §6.3): whether the actor holds `level` in `area` on the project, or in
 * at least one area with `"any"`. An admin holds everything. It does not check that the project exists.
 */
export function can(actor: Actor, projectId: number, area: AccessArea | "any", level: RequiredLevel): boolean {
	return reaches(rightsOn(actor, projectId), area, level);
}

/** The level `can()` grants in each area of a project, for showing the caller what they may do there. */
export function effectiveRights(actor: Actor, projectId: number): Rights {
	const levelIn = (area: AccessArea): AccessLevel => {
		if (can(actor, projectId, area, "write")) return "write";
		return can(actor, projectId, area, "read") ? "read" : "none";
	};
	return { reports: levelIn("reports"), settings: levelIn("settings"), notifications: levelIn("notifications") };
}

/**
 * Why an action on a project is refused (spec §7.2): `"hidden"` when the actor holds no right on it, so the answer is
 * the one of a project that does not exist (404); `"forbidden"` when they see it but `allowed` (a `can()` or
 * `isAdmin()` result) is false (403); undefined when the action may go ahead.
 */
export function projectRefusal(actor: Actor, projectId: number, allowed: boolean): "hidden" | "forbidden" | undefined {
	if (!can(actor, projectId, "any", "read")) return "hidden";
	return allowed ? undefined : "forbidden";
}

/** Whether the actor may do what only admins do (team, tracker and hub settings, creating and deleting projects). */
export function isAdmin(actor: Actor): boolean {
	return actor.role === "admin";
}

/**
 * The condition a list query adds on its project column to keep the projects where `can(actor, id, area, level)`
 * holds: undefined (no restriction) when it holds on every project. Use it with `and()` in `where()`.
 */
export function visibleProjects(
	actor: Actor,
	projectColumn: SQLiteColumn,
	area: AccessArea | "any",
	level: RequiredLevel,
): SQL | undefined {
	if (reaches(rightsOn(actor, null), area, level)) return undefined;
	const allowed = actor.access.flatMap((grant) =>
		grant.projectId !== null && can(actor, grant.projectId, area, level) ? [grant.projectId] : [],
	);
	return inArray(projectColumn, allowed);
}

/**
 * Replaces all of a member's access rows in one transaction, so a member never has a row for every project and
 * rows for chosen projects at once (spec §5.1). Validate the access with `memberAccessSchema` first.
 */
export function replaceMemberAccess(db: HubDatabase, userId: string, access: MemberAccess): void {
	const rows =
		access.scope === "all"
			? [{ userId, projectId: null, ...access.rights }]
			: access.projects.map(({ projectId, rights }) => ({ userId, projectId, ...rights }));
	db.transaction((tx) => {
		tx.delete(memberAccess).where(eq(memberAccess.userId, userId)).run();
		tx.insert(memberAccess).values(rows).run();
	});
}
