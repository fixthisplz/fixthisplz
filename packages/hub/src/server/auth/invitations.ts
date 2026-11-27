import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, isNull, lte, or, type SQL } from "drizzle-orm";
import type { MemberAccess } from "../../shared/access.js";
import type { Invitation, NewInvitation } from "../../shared/team.js";
import { replaceMemberAccess } from "../access.js";
import { recordAudit } from "../audit.js";
import type { Sealer } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { invitations, user } from "../db/schema/index.js";
import { enqueue } from "../jobs/queue.js";
import { missingProjects } from "../projects.js";
import { hashPassword, insertAccount, userIdByEmail } from "./accounts.js";
import type { HubAuth } from "./auth.js";

/** How long an invitation link works (spec §6.4); resending gives a new link for as long again. */
export const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** An invitation row and the name of the admin who sent it (null once their account is gone). */
export interface InvitationEntry {
	invitation: typeof invitations.$inferSelect;
	inviter: string | null;
}

/** Why an invitation link cannot be used. */
export type InvitationRefusal = "unknown" | "expired" | "used" | "cancelled";

/** The SHA-256 of an invitation token, base64url: the only form of the token the hub stores. */
export function hashInvitationToken(token: string): string {
	return createHash("sha256").update(token).digest("base64url");
}

/** The dashboard's page for an invitation token: the link shown once to the admin, and e-mailed with SMTP. */
export function invitationLink(hubUrl: string, token: string): string {
	return `${hubUrl}/invitations/${token}`;
}

// 256 random bits: a token cannot be guessed, so looking up its hash leaks nothing about which invitations exist.
function newToken(): { token: string; tokenHash: string } {
	const token = randomBytes(32).toString("base64url");
	return { token, tokenHash: hashInvitationToken(token) };
}

const expiry = () => new Date(Date.now() + INVITATION_LIFETIME_MS);

/** Drizzle's transaction, or the database itself. */
type Writer = Pick<HubDatabase, "insert">;

// The invitation e-mail, queued in the transaction that made the token; the token is sealed while the job waits.
function queueInvitationEmail(tx: Writer, invitationId: number, token: string, jobSealer: Sealer): void {
	enqueue(tx, {
		kind: "email.send",
		payload: { template: "invitation", invitationId, sealedToken: jobSealer.seal(token) },
	});
}
const isOpen = () => and(isNull(invitations.acceptedAt), isNull(invitations.cancelledAt));

/**
 * The invitations closed at or before `before` (spec §11.2): accepted, cancelled, or expired while open. They hold
 * an e-mail; the retention deletes them.
 */
export function closedInvitationsBefore(before: Date): SQL | undefined {
	return or(
		lte(invitations.acceptedAt, before),
		lte(invitations.cancelledAt, before),
		and(isOpen(), lte(invitations.expiresAt, before)),
	);
}

function entries(db: HubDatabase, where: SQL | undefined) {
	return db
		.select({ invitation: invitations, inviter: user.name })
		.from(invitations)
		.leftJoin(user, eq(user.id, invitations.invitedBy))
		.where(where);
}

const emailTaken = (db: HubDatabase, email: string) => userIdByEmail(db, email) !== undefined;

/**
 * Creates an invitation valid `INVITATION_LIFETIME_MS` and answers its token, which is stored only as a hash.
 * Refused for the e-mail of an existing account, of another open invitation, or when a chosen
 * project does not exist. With `jobSealer` (e-mails on), its e-mail is queued in the same transaction.
 */
export function createInvitation(
	db: HubDatabase,
	invitedBy: string,
	invite: NewInvitation,
	jobSealer: Sealer | undefined,
): { id: number; token: string } | "email_taken" | "invitation_exists" | "unknown_project" {
	const access = invite.role === "member" ? invite.access : null;
	if (access && missingProjects(db, access).length > 0) return "unknown_project";
	const { token, tokenHash } = newToken();
	return db.transaction((tx) => {
		if (emailTaken(db, invite.email)) return "email_taken";
		if (entries(db, and(eq(invitations.email, invite.email), isOpen())).get()) return "invitation_exists";
		const { id } = tx
			.insert(invitations)
			.values({ email: invite.email, role: invite.role, access, tokenHash, invitedBy, expiresAt: expiry() })
			.returning({ id: invitations.id })
			.get();
		if (jobSealer) queueInvitationEmail(tx, id, token, jobSealer);
		return { id, token };
	});
}

/** The open invitations (expired ones included, so they can be resent), oldest first. */
export function listOpenInvitations(db: HubDatabase): InvitationEntry[] {
	return entries(db, isOpen()).orderBy(asc(invitations.createdAt), asc(invitations.id)).all();
}

/** One open invitation by id; undefined when none, or accepted or cancelled. */
export function findOpenInvitation(db: HubDatabase, id: number): InvitationEntry | undefined {
	return entries(db, and(eq(invitations.id, id), isOpen())).get();
}

/** The invitation a link opens, or why it cannot be used. */
export function openInvitation(db: HubDatabase, token: string): InvitationEntry | { refusal: InvitationRefusal } {
	const entry = entries(db, eq(invitations.tokenHash, hashInvitationToken(token))).get();
	if (!entry) return { refusal: "unknown" };
	const { acceptedAt, cancelledAt, expiresAt } = entry.invitation;
	if (acceptedAt) return { refusal: "used" };
	if (cancelledAt) return { refusal: "cancelled" };
	if (expiresAt.getTime() <= Date.now()) return { refusal: "expired" };
	return entry;
}

/**
 * Gives an open invitation a new token and a new expiry: the previous link stops working. Undefined when not open.
 * With `jobSealer` (e-mails on), the new link is e-mailed (queued in the same transaction); an e-mail of the old link
 * still waiting is skipped when its turn comes.
 */
export function resendInvitation(db: HubDatabase, id: number, jobSealer: Sealer | undefined): string | undefined {
	const { token, tokenHash } = newToken();
	return db.transaction((tx) => {
		const { changes } = tx
			.update(invitations)
			.set({ tokenHash, expiresAt: expiry() })
			.where(and(eq(invitations.id, id), isOpen()))
			.run();
		if (changes !== 1) return undefined;
		if (jobSealer) queueInvitationEmail(tx, id, token, jobSealer);
		return token;
	});
}

/** Cancels an open invitation; false when it is not open. Its e-mail can be invited again. */
export function cancelInvitation(db: HubDatabase, id: number): boolean {
	const { changes } = db
		.update(invitations)
		.set({ cancelledAt: new Date() })
		.where(and(eq(invitations.id, id), isOpen()))
		.run();
	return changes === 1;
}

/** Cancels the open invitations an admin sent, before their account is deleted (spec §6.4). */
export function cancelInvitationsBy(db: HubDatabase, invitedBy: string): void {
	db.update(invitations)
		.set({ cancelledAt: new Date() })
		.where(and(eq(invitations.invitedBy, invitedBy), isOpen()))
		.run();
}

/**
 * Accepts an invitation: creates the account with the invitation's role, the member's access on the chosen projects
 * that still exist (none left means no access, never every project), and marks the invitation used, in one
 * transaction with its audit entry. Answers the new user's e-mail, to sign them in, or why it was refused.
 */
export async function acceptInvitation(
	db: HubDatabase,
	auth: HubAuth,
	token: string,
	person: { name: string; password: string },
): Promise<{ email: string } | { refusal: InvitationRefusal | "email_taken" }> {
	// Checked before hashing, so a wrong link costs no scrypt; checked again in the transaction, after the await.
	const early = openInvitation(db, token);
	if ("refusal" in early) return early;
	const passwordHash = await hashPassword(auth, person.password);
	return db.transaction(() => {
		const opened = openInvitation(db, token);
		if ("refusal" in opened) return opened;
		const { id, email, role, access } = opened.invitation;
		if (emailTaken(db, email)) return { refusal: "email_taken" as const };
		const userId = insertAccount(db, { name: person.name, email, role, passwordHash });
		const granted = access && withoutMissingProjects(db, access);
		if (granted) replaceMemberAccess(db, userId, granted);
		db.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, id)).run();
		const data = { role, access: granted ?? null };
		recordAudit(db, { actor: userId, action: "invitation.accepted", target: { kind: "invitation", id }, data });
		return { email };
	});
}

function withoutMissingProjects(db: HubDatabase, access: MemberAccess): MemberAccess | undefined {
	if (access.scope === "all") return access;
	const missing = new Set(missingProjects(db, access));
	const projects = access.projects.filter((project) => !missing.has(project.projectId));
	return projects.length > 0 ? { scope: "projects", projects } : undefined;
}

/** The API's view of an open invitation. */
export function describeInvitation({ invitation, inviter }: InvitationEntry): Invitation {
	return {
		id: invitation.id,
		email: invitation.email,
		role: invitation.role,
		access: invitation.access,
		invitedBy: inviter,
		createdAt: invitation.createdAt.toISOString(),
		expiresAt: invitation.expiresAt.toISOString(),
	};
}
