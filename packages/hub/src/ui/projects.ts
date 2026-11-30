import type { AccessArea, Rights } from "../shared/access.js";
import type { Me } from "../shared/account.js";
import type { Project } from "../shared/projects.js";
import { messages } from "./messages.js";

type Role = Me["user"]["role"];

/** What the dashboard offers on a project. Only a hint for hiding controls: the hub still decides every request. */
export interface ProjectPermissions {
	/** See the key, the snippet and the allowed addresses. */
	readSettings: boolean;
	/** Rename, recolour, archive, change the addresses, replace the key. */
	editSettings: boolean;
	delete: boolean;
	/** Rename, reorder, add and delete its statuses and priorities (admin). */
	editTracker: boolean;
	/** See its webhooks and their deliveries: a notifications right and `reports: read`, since webhooks carry reports. */
	readNotifications: boolean;
	/** Add, change, test and delete webhooks, reveal and rotate their secrets, redeliver: `notifications: write` and `reports: read`. */
	editNotifications: boolean;
}

export function projectPermissions(project: Project, role: Role): ProjectPermissions {
	return {
		readSettings: project.key !== null,
		editSettings: project.rights.settings === "write",
		delete: role === "admin",
		editTracker: role === "admin",
		readNotifications: project.rights.reports !== "none" && project.rights.notifications !== "none",
		editNotifications: project.rights.reports !== "none" && project.rights.notifications === "write",
	};
}

/** The topics of a project's page, each its own route under `/projects/:id/`, in the order of its sub-nav. */
export type ProjectTopic = "general" | "widget" | "addresses" | "members" | "notifications" | "tracker";

/**
 * The topics to offer: General to everyone who sees the project (read-only without `settings: write`), the next three
 * only when the answer carries the settings, Notifications with any notifications right and `reports: read` (read-only
 * without `notifications: write`),
 * the statuses and priorities to an admin. The first one is where `/projects/:id` leads.
 */
export function projectTopics(can: ProjectPermissions): ProjectTopic[] {
	return [
		"general",
		...(can.readSettings ? (["widget", "addresses", "members"] as const) : []),
		...(can.readNotifications ? (["notifications"] as const) : []),
		...(can.editTracker ? (["tracker"] as const) : []),
	];
}

/** The caller's rights on a project in a few words: "Reports: read and write · Settings: read". */
export function rightsSummary(rights: Rights, role: Role): string {
	const { access } = messages;
	if (role === "admin") return messages.projects.adminRights;
	// The areas in the order of the messages, without importing `accessAreas`, whose module bundles Zod.
	const held = (Object.keys(access.areas) as AccessArea[]).filter((area) => rights[area] !== "none");
	if (held.length === 0) return access.noRights;
	return held.map((area) => messages.labelled(access.areas[area], access.levels[rights[area]])).join(" · ");
}

/**
 * The three ways to add the widget to a site, its `endpoint` and `settingsUrl` (where it reads the masking setting)
 * filled in: npm, a script tag loading the CDN build pinned at `version`, and a script tag loading the build this
 * hub serves at `widgetUrl`.
 */
export function widgetSnippets(
	endpoint: string,
	settingsUrl: string,
	widgetUrl: string,
	version: string,
): { npm: string; script: string; hub: string } {
	const init = `FixThisPlz.init({ endpoint: ${JSON.stringify(endpoint)}, settingsUrl: ${JSON.stringify(settingsUrl)} });`;
	const scriptTag = (url: string) =>
		`<script type="module">\n\timport { FixThisPlz } from ${JSON.stringify(url)};\n\t${init}\n</script>`;
	return {
		npm: `npm install @fixthisplz/widget\n\nimport { FixThisPlz } from "@fixthisplz/widget";\n\n${init}`,
		script: scriptTag(`https://cdn.jsdelivr.net/npm/@fixthisplz/widget@${version}/dist/cdn/index.js`),
		hub: scriptTag(widgetUrl),
	};
}

/** Whether the text typed to confirm a deletion is the project's name. */
export function matchesProjectName(typed: string, name: string): boolean {
	return typed.trim() === name;
}
