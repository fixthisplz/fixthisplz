import { z } from "zod";
import { memberAccessSchema, rightsSchema } from "./access.js";
import { roleSchema } from "./account.js";

const adminAssignment = z.object({ role: z.literal("admin") });
const memberAssignment = z.object({ role: z.literal("member"), access: memberAccessSchema });

/** What an admin gives a person (spec §6.3): the admin role, or the member role with its access. */
export const assignmentSchema = z.discriminatedUnion("role", [adminAssignment, memberAssignment]);

export type Assignment = z.infer<typeof assignmentSchema>;

const email = { email: z.email().toLowerCase() };

/** The invitation form (spec §6.4): an e-mail and an `Assignment`. */
export const newInvitationSchema = z.discriminatedUnion("role", [
	adminAssignment.extend(email),
	memberAssignment.extend(email),
]);

export type NewInvitation = z.infer<typeof newInvitationSchema>;

/** An open invitation (neither accepted nor cancelled), as the team page lists it; expired ones can be resent. */
export const invitationSchema = z.object({
	id: z.number().int(),
	email: z.string(),
	role: roleSchema,
	/** The member's access; null for an admin. */
	access: memberAccessSchema.nullable(),
	/** The name of the admin who sent it, or null when their account is gone. */
	invitedBy: z.string().nullable(),
	createdAt: z.string(),
	expiresAt: z.string(),
});

export type Invitation = z.infer<typeof invitationSchema>;

/**
 * A created or resent invitation and its link, shown once: only a hash of its token is stored. `emailed`: the link was
 * also queued to the invited e-mail (with SMTP, spec §6.4).
 */
export const invitationLinkSchema = z.object({ invitation: invitationSchema, link: z.string(), emailed: z.boolean() });

export type InvitationLink = z.infer<typeof invitationLinkSchema>;

/** What the invitation page shows before the person sets their name and password. */
export const invitationPreviewSchema = z.object({
	email: z.string(),
	role: roleSchema,
	invitedBy: z.string().nullable(),
});

export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;

/** A person of the team, as the admin sees them. */
export const teamUserSchema = z.object({
	id: z.string(),
	name: z.string(),
	email: z.string(),
	role: roleSchema,
	/** A member's access; null for an admin, and for a member left without any (their chosen projects deleted). */
	access: memberAccessSchema.nullable(),
	/** Whether they use two-factor (spec §6.2). */
	twoFactor: z.boolean(),
	createdAt: z.string(),
});

export type TeamUser = z.infer<typeof teamUserSchema>;

/** Someone who holds a right on a project, as its settings list them (spec §6.3: `settings: read`). */
export const projectMemberSchema = z.object({
	id: z.string(),
	name: z.string(),
	email: z.string(),
	role: roleSchema,
	/** What `can()` grants them on this project; everything for an admin. */
	rights: rightsSchema,
});

export type ProjectMember = z.infer<typeof projectMemberSchema>;
