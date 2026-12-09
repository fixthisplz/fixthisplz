import { describe, expect, it } from "vitest";
import type { Rights } from "../../src/shared/access.js";
import type { Project } from "../../src/shared/projects.js";
import { messages } from "../../src/ui/messages.js";
import {
	matchesProjectName,
	projectPermissions,
	projectTopics,
	rightsSummary,
	widgetSnippets,
} from "../../src/ui/projects.js";

const ENDPOINT = "https://bugs.example.com/api/v1/projects/pk_abc/reports";
const SETTINGS_URL = "https://bugs.example.com/api/v1/projects/pk_abc/widget-settings";
const WIDGET_URL = "https://bugs.example.com/widget.js";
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
			? {
					publicKey: "pk_abc",
					endpoint: ENDPOINT,
					settingsUrl: SETTINGS_URL,
					widgetUrl: WIDGET_URL,
					previousKeyExpiresAt: null,
				}
			: null,
		masking: withKey ? { enabled: true, keys: ["token"] } : null,
		widgetDisplay: null,
	};
}

describe("projectPermissions", () => {
	it("lets an admin do everything", () => {
		expect(projectPermissions(project(ALL_WRITE), "admin")).toEqual({
			readSettings: true,
			editSettings: true,
			delete: true,
			editTracker: true,
			readNotifications: true,
			editNotifications: true,
		});
	});

	it("lets a member with settings: write change the project but not delete it", () => {
		expect(projectPermissions(project(ALL_WRITE), "member")).toEqual({
			readSettings: true,
			editSettings: true,
			delete: false,
			editTracker: false,
			readNotifications: true,
			editNotifications: true,
		});
	});

	it("shows the settings read-only to a member with settings: read", () => {
		const rights: Rights = { reports: "write", settings: "read", notifications: "none" };
		expect(projectPermissions(project(rights), "member")).toEqual({
			readSettings: true,
			editSettings: false,
			delete: false,
			editTracker: false,
			readNotifications: false,
			editNotifications: false,
		});
	});

	it("hides the settings from a member without settings rights, whose answer carries no key", () => {
		const rights: Rights = { reports: "read", settings: "none", notifications: "none" };
		expect(projectPermissions(project(rights, false), "member")).toEqual({
			readSettings: false,
			editSettings: false,
			delete: false,
			editTracker: false,
			readNotifications: false,
			editNotifications: false,
		});
	});

	it("shows the notifications read-only to a member with notifications: read and reports: read", () => {
		const rights: Rights = { reports: "read", settings: "none", notifications: "read" };
		expect(projectPermissions(project(rights, false), "member")).toMatchObject({
			readNotifications: true,
			editNotifications: false,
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

	it("adds the notifications, then the statuses and priorities last, for an admin", () => {
		expect(projectTopics(projectPermissions(project(ALL_WRITE), "admin"))).toEqual([
			"general",
			"widget",
			"addresses",
			"members",
			"notifications",
			"tracker",
		]);
	});

	it.each([
		["read", ["general", "notifications"]],
		["write", ["general", "notifications"]],
		["none", ["general"]],
	] as const)("with notifications: %s and no settings, offers %j", (level, topics) => {
		const rights: Rights = { reports: "read", settings: "none", notifications: level };
		expect(projectTopics(projectPermissions(project(rights, false), "member"))).toEqual(topics);
	});

	it.each(["read", "write"] as const)(
		"hides the notifications with notifications: %s but no reports right",
		(level) => {
			const rights: Rights = { reports: "none", settings: "none", notifications: level };
			const can = projectPermissions(project(rights, false), "member");
			expect(can).toMatchObject({ readNotifications: false, editNotifications: false });
			expect(projectTopics(can)).toEqual(["general"]);
		},
	);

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
		const { npm } = widgetSnippets(ENDPOINT, SETTINGS_URL, WIDGET_URL, "0.3.1");
		expect(npm).toContain("npm install @fixthisplz/widget");
		expect(npm).toContain('import { FixThisPlz } from "@fixthisplz/widget";');
		expect(npm).toContain(init);
	});

	it("gives the script-tag form, loading the pinned CDN build", () => {
		const { script } = widgetSnippets(ENDPOINT, SETTINGS_URL, WIDGET_URL, "0.3.1");
		expect(script).toMatch(/^<script type="module">/);
		expect(script).toContain("https://cdn.jsdelivr.net/npm/@fixthisplz/widget@0.3.1/dist/cdn/index.js");
		expect(script).toContain(init);
		expect(script).toMatch(/<\/script>$/);
	});

	it("gives the script-tag form loading the widget from this hub, the version it was built with", () => {
		const { hub } = widgetSnippets(ENDPOINT, SETTINGS_URL, WIDGET_URL, "0.3.1");
		expect(hub).toMatch(/^<script type="module">/);
		expect(hub).toContain('import { FixThisPlz } from "https://bugs.example.com/widget.js";');
		expect(hub).toContain(init);
		expect(hub).not.toContain("jsdelivr");
	});

	it("quotes the URLs as JavaScript strings", () => {
		const { npm } = widgetSnippets('https://bugs.example.com/a"b', 'https://bugs.example.com/c"d', WIDGET_URL, "0.3.1");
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
