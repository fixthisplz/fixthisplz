import { describe, expect, it } from "vitest";
import type { Rights } from "../../src/shared/access.js";
import { ApiError } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import {
	accessLines,
	assignmentOf,
	DEFAULT_RIGHTS,
	draftFor,
	expiryText,
	invitationLinkProblem,
	withProjectChosen,
	withRights,
} from "../../src/ui/team.js";

const READ_ONLY: Rights = { reports: "read", settings: "read", notifications: "read" };
const NAMES = new Map([
	[1, "Boulangerie Martin"],
	[2, "Docs"],
]);

describe("draftFor", () => {
	it("starts an invitation as a member whose scope is still to choose", () => {
		expect(draftFor()).toEqual({ role: "member", scope: null, rights: DEFAULT_RIGHTS, projects: [] });
	});

	it("reads back a member's rights on every project", () => {
		expect(draftFor({ role: "member", access: { scope: "all", rights: READ_ONLY } })).toEqual({
			role: "member",
			scope: "all",
			rights: READ_ONLY,
			projects: [],
		});
	});

	it("reads back a member's chosen projects", () => {
		const projects = [{ projectId: 2, rights: READ_ONLY }];
		expect(draftFor({ role: "member", access: { scope: "projects", projects } })).toEqual({
			role: "member",
			scope: "projects",
			rights: DEFAULT_RIGHTS,
			projects,
		});
	});

	it("leaves the scope to choose for an admin or a member left without access", () => {
		expect(draftFor({ role: "admin", access: null }).scope).toBeNull();
		expect(draftFor({ role: "member", access: null }).scope).toBeNull();
	});
});

describe("withProjectChosen and withRights", () => {
	it("adds a chosen project with the default rights, and removes it", () => {
		const chosen = withProjectChosen(draftFor(), 1, true);
		expect(chosen.projects).toEqual([{ projectId: 1, rights: DEFAULT_RIGHTS }]);
		expect(withProjectChosen(chosen, 1, false).projects).toEqual([]);
	});

	it("never adds a project twice", () => {
		const twice = withProjectChosen(withProjectChosen(draftFor(), 1, true), 1, true);
		expect(twice.projects).toHaveLength(1);
	});

	it("changes the rights on every project, or on one chosen project only", () => {
		const draft = withProjectChosen(withProjectChosen(draftFor(), 1, true), 2, true);
		expect(withRights(draft, null, READ_ONLY).rights).toEqual(READ_ONLY);
		expect(withRights(draft, 2, READ_ONLY).projects).toEqual([
			{ projectId: 1, rights: DEFAULT_RIGHTS },
			{ projectId: 2, rights: READ_ONLY },
		]);
	});
});

describe("assignmentOf", () => {
	it("gives an admin without access", () => {
		expect(assignmentOf({ ...draftFor(), role: "admin" })).toEqual({ role: "admin" });
	});

	it("refuses a member whose scope was not chosen", () => {
		expect(assignmentOf(draftFor())).toEqual({ problem: "scope" });
	});

	it("gives a member every project with one set of rights", () => {
		expect(assignmentOf({ ...draftFor(), scope: "all", rights: READ_ONLY })).toEqual({
			role: "member",
			access: { scope: "all", rights: READ_ONLY },
		});
	});

	it("refuses chosen projects when none is chosen: an empty selection never means every project", () => {
		expect(assignmentOf({ ...draftFor(), scope: "projects" })).toEqual({ problem: "projects" });
	});

	it("gives a member the chosen projects with their own rights", () => {
		const draft = withRights(withProjectChosen({ ...draftFor(), scope: "projects" }, 2, true), 2, READ_ONLY);
		expect(assignmentOf(draft)).toEqual({
			role: "member",
			access: { scope: "projects", projects: [{ projectId: 2, rights: READ_ONLY }] },
		});
	});
});

describe("accessLines", () => {
	it("says an admin holds every right", () => {
		expect(accessLines("admin", null, NAMES)).toEqual([messages.projects.adminRights]);
	});

	it("says a member without access has none", () => {
		expect(accessLines("member", null, NAMES)).toEqual([messages.team.noAccess]);
	});

	it("names every project for a member with every project", () => {
		expect(accessLines("member", { scope: "all", rights: READ_ONLY }, NAMES)).toEqual([
			"All projects: Reports: read · Settings: read · Notifications: read",
		]);
	});

	it("gives one line per chosen project, by name", () => {
		const access = {
			scope: "projects" as const,
			projects: [
				{ projectId: 2, rights: { reports: "write", settings: "none", notifications: "none" } as Rights },
				{ projectId: 9, rights: READ_ONLY },
			],
		};
		expect(accessLines("member", access, NAMES)).toEqual([
			"Docs: Reports: read and write",
			"Project #9: Reports: read · Settings: read · Notifications: read",
		]);
	});
});

describe("expiryText", () => {
	const now = new Date("2026-11-24T10:00:00.000Z");

	it("counts the days left, rounding up", () => {
		expect(expiryText("2026-12-01T10:00:00.000Z", now)).toBe("Expires in 7 days");
		expect(expiryText("2026-11-24T11:00:00.000Z", now)).toBe("Expires in 1 day");
	});

	it("says when the link expired", () => {
		expect(expiryText("2026-11-24T10:00:00.000Z", now)).toBe(messages.team.expired);
		expect(expiryText("2026-11-20T10:00:00.000Z", now)).toBe(messages.team.expired);
	});
});

describe("invitationLinkProblem", () => {
	it.each([
		["hub_not_found", 404, messages.invitation.unknown],
		["hub_invitation_expired", 410, messages.invitation.expired],
		["hub_invitation_used", 410, messages.invitation.used],
		["hub_invitation_cancelled", 410, messages.invitation.cancelled],
		["hub_email_taken", 409, messages.invitation.emailTaken],
	])("explains %s", (code, status, text) => {
		expect(invitationLinkProblem(new ApiError(status, code, "server text"))).toBe(text);
	});

	it("falls back to the dashboard's error texts", () => {
		expect(invitationLinkProblem(new TypeError("Failed to fetch"))).toBe(messages.errors.unexpected);
	});
});
