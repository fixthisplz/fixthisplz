import { describe, expect, it } from "vitest";
import type { Rights } from "../../src/shared/access.js";
import type { Project } from "../../src/shared/projects.js";
import { messages } from "../../src/ui/messages.js";
import {
	matchesProjectName,
	projectPermissions,
	projectsToPick,
	projectTopics,
	rightsSummary,
	widgetSnippets,
} from "../../src/ui/projects.js";

const ENDPOINT = "https://bugs.example.com/api/v1/projects/pk_abc/reports";
const SETTINGS_URL = "https://bugs.example.com/api/v1/projects/pk_abc/widget-settings";
const ALL_WRITE: Rights = { reports: "write", settings: "write", notifications: "write" };

function project(rights: Rights, withKey = true): Project {
	return {
		id: 7,
		name: "Boulangerie Martin",
		color: "orange",
		createdAt: "2026-11-24T10:00:00.000Z",
		archivedAt: null,
		rights,
		key: withKey
			? { publicKey: "pk_abc", endpoint: ENDPOINT, settingsUrl: SETTINGS_URL, previousKeyExpiresAt: null }
			: null,
		masking: withKey ? { enabled: true, keys: ["token"] } : null,
	};
}

describe("projectPermissions", () => {
	it("lets an admin do everything", () => {
		expect(projectPermissions(project(ALL_WRITE), "admin")).toEqual({
			readSettings: true,
			editSettings: true,
			delete: true,
		});
	});

	it("lets a member with settings: write change the project but not delete it", () => {
		expect(projectPermissions(project(ALL_WRITE), "member")).toEqual({
			readSettings: true,
			editSettings: true,
			delete: false,
		});
	});

	it("shows the settings read-only to a member with settings: read", () => {
		const rights: Rights = { reports: "write", settings: "read", notifications: "none" };
		expect(projectPermissions(project(rights), "member")).toEqual({
			readSettings: true,
			editSettings: false,
			delete: false,
		});
	});

	it("hides the settings from a member without settings rights, whose answer carries no key", () => {
		const rights: Rights = { reports: "read", settings: "none", notifications: "none" };
		expect(projectPermissions(project(rights, false), "member")).toEqual({
			readSettings: false,
			editSettings: false,
			delete: false,
		});
	});
});

describe("projectTopics", () => {
	it("offers every topic, General first, to someone who can read the settings", () => {
		const rights: Rights = { reports: "none", settings: "read", notifications: "none" };
		expect(projectTopics(projectPermissions(project(rights), "member"))).toEqual([
			"general",
			"widget",
			"addresses",
			"members",
		]);
	});

	it("offers only General to someone whose answer carries no settings", () => {
		const rights: Rights = { reports: "write", settings: "none", notifications: "none" };
		expect(projectTopics(projectPermissions(project(rights, false), "member"))).toEqual(["general"]);
	});
});

describe("rightsSummary", () => {
	it("says an admin holds every right", () => {
		expect(rightsSummary(ALL_WRITE, "admin")).toBe(messages.projects.adminRights);
	});

	it("lists the areas a member holds, with their level", () => {
		expect(rightsSummary({ reports: "write", settings: "read", notifications: "none" }, "member")).toBe(
			"Reports: read and write · Settings: read",
		);
	});
});

describe("widgetSnippets", () => {
	const init = `FixThisPlz.init({ endpoint: "${ENDPOINT}", settingsUrl: "${SETTINGS_URL}" });`;

	it("gives the npm form with the endpoint and the settings URL filled in", () => {
		const { npm } = widgetSnippets(ENDPOINT, SETTINGS_URL, "0.3.1");
		expect(npm).toContain("npm install @fixthisplz/widget");
		expect(npm).toContain('import { FixThisPlz } from "@fixthisplz/widget";');
		expect(npm).toContain(init);
	});

	it("gives the script-tag form, loading the pinned CDN build", () => {
		const { script } = widgetSnippets(ENDPOINT, SETTINGS_URL, "0.3.1");
		expect(script).toMatch(/^<script type="module">/);
		expect(script).toContain("https://cdn.jsdelivr.net/npm/@fixthisplz/widget@0.3.1/dist/cdn/index.js");
		expect(script).toContain(init);
		expect(script).toMatch(/<\/script>$/);
	});

	it("quotes the URLs as JavaScript strings", () => {
		const { npm } = widgetSnippets('https://bugs.example.com/a"b', 'https://bugs.example.com/c"d', "0.3.1");
		expect(npm).toContain('endpoint: "https://bugs.example.com/a\\"b"');
		expect(npm).toContain('settingsUrl: "https://bugs.example.com/c\\"d"');
	});
});

describe("matchesProjectName", () => {
	it("accepts the project's name, ignoring surrounding spaces", () => {
		expect(matchesProjectName(" Boulangerie Martin ", "Boulangerie Martin")).toBe(true);
	});

	it("refuses anything else, including another case", () => {
		expect(matchesProjectName("boulangerie martin", "Boulangerie Martin")).toBe(false);
		expect(matchesProjectName("", "Boulangerie Martin")).toBe(false);
	});
});

describe("projectsToPick", () => {
	const named = (id: number, name: string): Project => ({ ...project(ALL_WRITE), id, name });
	const projects = [named(1, "Boulangerie Martin"), named(2, "Docs"), named(3, "Café Élan")];
	const ids = (list: Project[]) => list.map((entry) => entry.id);

	it("offers every project not chosen yet, in the list's order, while nothing is typed", () => {
		expect(ids(projectsToPick(projects, [2], ""))).toEqual([1, 3]);
		expect(ids(projectsToPick(projects, [], "  "))).toEqual([1, 2, 3]);
	});

	it("keeps the projects whose name contains the typed text, ignoring case, accents and outer spaces", () => {
		expect(ids(projectsToPick(projects, [], " MARTIN "))).toEqual([1]);
		expect(ids(projectsToPick(projects, [], "cafe el"))).toEqual([3]);
		expect(ids(projectsToPick(projects, [], "o"))).toEqual([1, 2]);
	});

	it("never offers a chosen project, even when its name matches", () => {
		expect(projectsToPick(projects, [2], "docs")).toEqual([]);
	});
});
