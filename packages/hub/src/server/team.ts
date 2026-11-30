import { asc, eq, isNull, or } from "drizzle-orm";
import type { MemberAccess } from "../shared/access.js";
import type { Assignee } from "../shared/reports.js";
import type { Assignment, ProjectMember, TeamUser } from "../shared/team.js";
import { type AccessGrant, type Actor, can, effectiveRights, loadActor, replaceMemberAccess } from "./access.js";
import { cancelInvitationsBy } from "./auth/invitations.js";
import type { HubDatabase } from "./db/database.js";
import { memberAccess, reports, user } from "./db/schema/index.js";
import { missingProjects } from "./projects.js";
import { changeReport } from "./reports.js";

const columns = {
	id: user.id,
	name: user.name,
	email: user.email,
	role: user.role,
	twoFactorEnabled: user.twoFactorEnabled,
	createdAt: user.createdAt,
};
type UserRow = { [K in keyof typeof columns]: (typeof user.$inferSelect)[K] };

function grantsOf(db: HubDatabase, userId?: string): (AccessGrant & { userId: string })[] {
	return db
		.select()
		.from(memberAccess)
		.where(userId === undefined ? undefined : eq(memberAccess.userId, userId))
		.orderBy(asc(memberAccess.projectId))
		.all()
		.map(({ userId, projectId, ...rights }) => ({ userId, projectId, rights }));
}

// A member's rows as the `MemberAccess` they were written from; null for an admin or a member without rows.
function accessOf(row: UserRow, grants: AccessGrant[]): MemberAccess | null {
	const [first] = grants;
	if (row.role === "admin" || !first) return null;
	if (first.projectId === null) return { scope: "all", rights: first.rights };
	return {
		scope: "projects",
		projects: grants.flatMap(({ projectId, rights }) => (projectId === null ? [] : [{ projectId, rights }])),
	};
}

function describe(row: UserRow, grants: AccessGrant[]): TeamUser {
	const { twoFactorEnabled, ...person } = row;
	return {
		...person,
		access: accessOf(row, grants),
		twoFactor: twoFactorEnabled,
		createdAt: row.createdAt.toISOString(),
	};
}

/** Everyone with an account, by name, with their role and access. */
export function listTeam(db: HubDatabase): TeamUser[] {
	const grants = grantsOf(db);
	return db
		.select(columns)
		.from(user)
		.orderBy(asc(user.name), asc(user.id))
		.all()
		.map((row) =>
			describe(
				row,
				grants.filter((grant) => grant.userId === row.id),
			),
		);
}

/** One person of the team; undefined for an unknown id. */
export function findTeamUser(db: HubDatabase, userId: string): TeamUser | undefined {
	const row = db.select(columns).from(user).where(eq(user.id, userId)).get();
	return row && describe(row, grantsOf(db, userId));
}

/**
 * The people who hold a right on the project, as `can()` decides: the admins, then the members
 * whose every-project row or row for this project grants at least `read` somewhere. Admins first, then by name.
 */
export function listProjectMembers(db: HubDatabase, projectId: number): ProjectMember[] {
	const grants = db
		.select()
		.from(memberAccess)
		.where(or(isNull(memberAccess.projectId), eq(memberAccess.projectId, projectId)))
		.all()
		.map(({ userId, projectId, ...rights }) => ({ userId, projectId, rights }));
	// The role sorts admins first: "admin" comes before "member".
	const people = db
		.select({ id: user.id, name: user.name, email: user.email, role: user.role })
		.from(user)
		.orderBy(asc(user.role), asc(user.name), asc(user.email))
		.all();
	return people.flatMap((person) => {
		const access = grants.filter((grant) => grant.userId === person.id);
		const actor: Actor = { id: person.id, role: person.role, access };
		return can(actor, projectId, "any", "read") ? [{ ...person, rights: effectiveRights(actor, projectId) }] : [];
	});
}

/** Who a report of the project can be assigned to: its members who write its reports, in `listProjectMembers()` order. */
export function listAssignees(db: HubDatabase, projectId: number): Assignee[] {
	return listProjectMembers(db, projectId).flatMap(({ id, name, rights }) =>
		rights.reports === "write" ? [{ id, name }] : [],
	);
}

// Whether this user is the only admin: the hub must always keep one.
function isLastAdmin(db: HubDatabase, userId: string): boolean {
	const admins = db.select({ id: user.id }).from(user).where(eq(user.role, "admin")).all();
	return admins.length === 1 && admins[0]?.id === userId;
}

// Unassigns the person from the reports of every project whose reports they no longer write (spec §6.3), each with
// its history entry by `byUserId`; a change of the system, which notifies nobody (spec §10).
function unassignWithoutWrite(db: HubDatabase, userId: string, byUserId: string): void {
	const person = loadActor(db, userId);
	if (!person) throw new Error("The person just changed does not exist");
	for (const row of db.select().from(reports).where(eq(reports.assigneeId, userId)).all()) {
		if (!can(person, row.projectId, "reports", "write"))
			changeReport(db, row, byUserId, { assigneeId: null }, { notify: false });
	}
}

/**
 * Gives a person a role and, for a member, replaces their access, in one transaction (an admin keeps no access row);
 * they are unassigned from the reports of the projects whose reports they no longer write, each change by `byUserId`.
 * Refused for the last admin, and when a chosen project does not exist; nothing changes then.
 */
export function assignUser(
	db: HubDatabase,
	byUserId: string,
	userId: string,
	assignment: Assignment,
): "assigned" | "unknown_user" | "unknown_project" | "last_admin" {
	if (assignment.role === "member" && missingProjects(db, assignment.access).length > 0) return "unknown_project";
	return db.transaction(() => {
		if (!db.select({ id: user.id }).from(user).where(eq(user.id, userId)).get()) return "unknown_user";
		if (assignment.role === "member" && isLastAdmin(db, userId)) return "last_admin";
		db.update(user).set({ role: assignment.role }).where(eq(user.id, userId)).run();
		if (assignment.role === "member") replaceMemberAccess(db, userId, assignment.access);
		else db.delete(memberAccess).where(eq(memberAccess.userId, userId)).run();
		unassignWithoutWrite(db, userId, byUserId);
		return "assigned";
	});
}

/**
 * Deletes a person's account (spec §6.4), in one transaction: the invitations they still had open are cancelled, then
 * their sessions, password and access rows go with the account (foreign keys); what refers to them stays, without them
 * (`invitations.invited_by` becomes null). Their e-mail can be invited again. Refused for the admin's own account,
 * which also keeps the hub an admin: the one deleting stays.
 */
export function deleteUser(db: HubDatabase, adminId: string, userId: string): "deleted" | "unknown_user" | "self" {
	if (userId === adminId) return "self";
	return db.transaction(() => {
		if (!db.select({ id: user.id }).from(user).where(eq(user.id, userId)).get()) return "unknown_user";
		cancelInvitationsBy(db, userId);
		db.delete(user).where(eq(user.id, userId)).run();
		return "deleted";
	});
}
