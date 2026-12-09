import { describe, expect, it } from "vitest";
import type { Rights } from "../../src/shared/access.js";
import type { Project } from "../../src/shared/projects.js";
import {
	inboxEmptyState,
	inboxReportsPath,
	inboxSearch,
	nextRowIndex,
	pagePath,
	parseInboxFilters,
	reportProjects,
	trackerLabel,
	unreadBadge,
} from "../../src/ui/inbox.js";

const READ: Rights = { reports: "read", settings: "none", notifications: "none" };
const SETTINGS_ONLY: Rights = { reports: "none", settings: "write", notifications: "none" };

function project(id: number, rights: Rights = READ, withKey = false): Project {
	return {
		id,
		name: `Site ${id}`,
		color: "purple",
		createdAt: "2026-11-24T10:00:00.000Z",
		archivedAt: null,
		rights,
		key: withKey
			? {
					publicKey: "pk_abc",
					endpoint: "https://hub/x",
					settingsUrl: "https://hub/y",
					widgetUrl: "https://hub/widget.js",
					previousKeyExpiresAt: null,
				}
			: null,
		masking: withKey ? { enabled: true, keys: ["token"] } : null,
		widgetDisplay: null,
	};
}

describe("parseInboxFilters", () => {
	it("reads the project and the status from the address", () => {
		expect(parseInboxFilters(new URLSearchParams("project=3&status=seen"))).toEqual({ project: 3, status: "seen" });
	});

	it("ignores a project that is not an id and a status outside the inbox", () => {
		expect(parseInboxFilters(new URLSearchParams("project=abc&status=fixed"))).toEqual({
			project: null,
			status: null,
		});
		expect(parseInboxFilters(new URLSearchParams("project=-2"))).toEqual({ project: null, status: null });
		expect(parseInboxFilters(new URLSearchParams(""))).toEqual({ project: null, status: null });
	});
});

describe("inboxSearch", () => {
	it("writes only the filters that are set, as parseInboxFilters reads them", () => {
		expect(inboxSearch({ project: 3, status: "new" })).toBe("?project=3&status=new");
		expect(inboxSearch({ project: null, status: "seen" })).toBe("?status=seen");
		expect(inboxSearch({ project: null, status: null })).toBe("");
	});
});

describe("inboxReportsPath", () => {
	it("asks for the reports to triage, newest first, of every project by default", () => {
		expect(inboxReportsPath({ project: null, status: null }, null)).toBe("/reports?inbox=true&sort=newest");
	});

	it("narrows to a project and a status, and continues after a cursor", () => {
		expect(inboxReportsPath({ project: 3, status: "new" }, "abc=")).toBe(
			"/reports?inbox=true&sort=newest&project=3&status=new&cursor=abc%3D",
		);
	});
});

describe("nextRowIndex", () => {
	it("moves down and up one row, staying inside the list", () => {
		expect(nextRowIndex(0, "ArrowDown", 3)).toBe(1);
		expect(nextRowIndex(2, "ArrowDown", 3)).toBe(2);
		expect(nextRowIndex(1, "ArrowUp", 3)).toBe(0);
		expect(nextRowIndex(0, "ArrowUp", 3)).toBe(0);
	});

	it("jumps to the first and the last row", () => {
		expect(nextRowIndex(1, "Home", 3)).toBe(0);
		expect(nextRowIndex(0, "End", 3)).toBe(2);
	});

	it("starts at the first row when no row has the focus yet", () => {
		expect(nextRowIndex(-1, "ArrowDown", 3)).toBe(0);
	});

	it("leaves the other keys to the browser", () => {
		expect(nextRowIndex(0, "Enter", 3)).toBeNull();
		expect(nextRowIndex(0, "a", 3)).toBeNull();
	});
});

describe("unreadBadge", () => {
	it("shows nothing without unread reports, the count up to 99, then 99+", () => {
		expect(unreadBadge(0)).toBe("");
		expect(unreadBadge(7)).toBe("7");
		expect(unreadBadge(99)).toBe("99");
		expect(unreadBadge(100)).toBe("99+");
	});
});

describe("trackerLabel", () => {
	const names = { new: "New", in_progress: "In progress" };

	it("takes the label the hub gives, else the dashboard's name for the key, else the key", () => {
		expect(trackerLabel({ key: "new", label: "Inbox" }, names)).toBe("Inbox");
		expect(trackerLabel({ key: "in_progress", label: null }, names)).toBe("In progress");
		expect(trackerLabel({ key: "blocked", label: null }, names)).toBe("blocked");
	});
});

describe("pagePath", () => {
	it("keeps the path and the query of a page address", () => {
		expect(pagePath("https://shop.example.com/checkout?step=2#pay")).toBe("/checkout?step=2");
		expect(pagePath("https://shop.example.com")).toBe("/");
	});

	it("shows the page as the reporter saw it, not percent-encoded", () => {
		expect(pagePath("http://localhost:5173/?mode=…&capture=…")).toBe("/?mode=…&capture=…");
		expect(pagePath("https://shop.example.com/café?q=thé")).toBe("/café?q=thé");
	});

	it("keeps an escape it cannot decode as it is", () => {
		expect(pagePath("https://shop.example.com/100%25?x=%E2")).toBe("/100%25?x=%E2");
	});

	it("shows an address it cannot read as it is", () => {
		expect(pagePath("not a url")).toBe("not a url");
	});
});

describe("reportProjects", () => {
	it("keeps the projects whose reports the user can read", () => {
		expect(reportProjects([project(1), project(2, SETTINGS_ONLY)]).map(({ id }) => id)).toEqual([1]);
	});
});

describe("inboxEmptyState", () => {
	it("tells an admin without a project to create one", () => {
		expect(inboxEmptyState({ projects: [], filtered: false, isAdmin: true })).toEqual({ kind: "noProjectAdmin" });
	});

	it("tells a member without a project to ask an admin", () => {
		expect(inboxEmptyState({ projects: [], filtered: false, isAdmin: false })).toEqual({ kind: "noProjectMember" });
	});

	it("says no report matches when filters are set", () => {
		expect(inboxEmptyState({ projects: [project(1)], filtered: true, isAdmin: true })).toEqual({ kind: "noMatch" });
	});

	it("leads to the Widget topic of the only project whose settings the user reads", () => {
		const projects = [project(1, READ, true), project(2)];
		expect(inboxEmptyState({ projects, filtered: false, isAdmin: false })).toEqual({
			kind: "nothingToTriage",
			widgetLink: "/projects/1/widget",
		});
	});

	it("leads to the projects list when several projects, or none, show their widget", () => {
		expect(
			inboxEmptyState({ projects: [project(1, READ, true), project(2, READ, true)], filtered: false, isAdmin: true }),
		).toEqual({ kind: "nothingToTriage", widgetLink: "/projects" });
		expect(inboxEmptyState({ projects: [project(1)], filtered: false, isAdmin: false })).toEqual({
			kind: "nothingToTriage",
			widgetLink: "/projects",
		});
	});
});
