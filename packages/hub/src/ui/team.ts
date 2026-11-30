import type { MemberAccess, Rights } from "../shared/access.js";
import type { Me } from "../shared/account.js";
import type { Assignment } from "../shared/team.js";
import { ApiError } from "./api.js";
import { errorMessage, messages } from "./messages.js";
import { rightsSummary } from "./projects.js";

type Role = Me["user"]["role"];
type ProjectRights = { projectId: number; rights: Rights };

/** The rights a new rights grid starts with: triage the reports, see the settings, nothing on notifications. */
export const DEFAULT_RIGHTS: Rights = { reports: "write", settings: "read", notifications: "none" };

/**
 * The role and access form while it is being filled in. `scope` stays null until the admin picks "All projects" or
 * "Chosen projects" (spec §6.3: an explicit choice); `rights` are those on every project, `projects` the chosen ones.
 */
export interface AccessDraft {
	role: Role;
	scope: MemberAccess["scope"] | null;
	rights: Rights;
	projects: ProjectRights[];
}

/** The form for a new invitation, or filled in with a person's current role and access. */
export function draftFor(person?: { role: Role; access: MemberAccess | null }): AccessDraft {
	const draft: AccessDraft = { role: person?.role ?? "member", scope: null, rights: DEFAULT_RIGHTS, projects: [] };
	const access = person?.access;
	if (!access) return draft;
	if (access.scope === "all") return { ...draft, scope: "all", rights: access.rights };
	return { ...draft, scope: "projects", projects: access.projects };
}

/** Adds a chosen project with `DEFAULT_RIGHTS` (once), or removes it. */
export function withProjectChosen(draft: AccessDraft, projectId: number, chosen: boolean): AccessDraft {
	const others = draft.projects.filter((entry) => entry.projectId !== projectId);
	const kept = draft.projects.find((entry) => entry.projectId === projectId);
	if (!chosen) return { ...draft, projects: others };
	return kept ? draft : { ...draft, projects: [...draft.projects, { projectId, rights: DEFAULT_RIGHTS }] };
}

/** Sets the rights on every project (`projectId` null) or on one chosen project. */
export function withRights(draft: AccessDraft, projectId: number | null, rights: Rights): AccessDraft {
	if (projectId === null) return { ...draft, rights };
	return {
		...draft,
		projects: draft.projects.map((entry) => (entry.projectId === projectId ? { projectId, rights } : entry)),
	};
}

/** What the form gives the hub, or what is still missing: the scope, or at least one chosen project. */
export function assignmentOf(draft: AccessDraft): Assignment | { problem: "scope" | "projects" } {
	if (draft.role === "admin") return { role: "admin" };
	if (draft.scope === null) return { problem: "scope" };
	if (draft.scope === "all") return { role: "member", access: { scope: "all", rights: draft.rights } };
	if (draft.projects.length === 0) return { problem: "projects" };
	return { role: "member", access: { scope: "projects", projects: draft.projects } };
}

/** A person's or an invitation's access in a few lines: "All projects: Reports: read", or one line per project. */
export function accessLines(role: Role, access: MemberAccess | null, projectNames: Map<number, string>): string[] {
	const { team } = messages;
	if (role === "admin") return [messages.projects.adminRights];
	if (!access) return [team.noAccess];
	if (access.scope === "all") return [messages.labelled(team.allProjects, rightsSummary(access.rights, role))];
	return access.projects.map(({ projectId, rights }) => {
		const name = projectNames.get(projectId) ?? team.unknownProject(projectId);
		return messages.labelled(name, rightsSummary(rights, role));
	});
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Expires in 6 days", counting a started day as a day, or "Expired". */
export function expiryText(expiresAt: string, now: Date): string {
	const days = Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / DAY_MS);
	return days > 0 ? messages.team.expiresIn(days) : messages.team.expired;
}

const linkProblems: Record<string, string> = {
	hub_not_found: messages.invitation.unknown,
	hub_invitation_expired: messages.invitation.expired,
	hub_invitation_used: messages.invitation.used,
	hub_invitation_cancelled: messages.invitation.cancelled,
	hub_email_taken: messages.invitation.emailTaken,
};

/** Why an invitation link cannot be opened or accepted, in the invited person's words; else `errorMessage()`. */
export function invitationLinkProblem(error: unknown): string {
	if (error instanceof ApiError && Object.hasOwn(linkProblems, error.code)) return linkProblems[error.code] as string;
	return errorMessage(error);
}
