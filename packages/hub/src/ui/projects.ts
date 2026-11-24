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
}

export function projectPermissions(project: Project, role: Role): ProjectPermissions {
	return {
		readSettings: project.key !== null,
		editSettings: project.rights.settings === "write",
		delete: role === "admin",
	};
}

/** The topics of a project's page, each its own route under `/projects/:id/`, in the order of its sub-nav. */
export type ProjectTopic = "general" | "widget" | "addresses" | "members";

/**
 * The topics to offer: General to everyone who sees the project (read-only without `settings: write`), the others
 * only when the answer carries the settings. The first one is where `/projects/:id` leads.
 */
export function projectTopics(can: ProjectPermissions): ProjectTopic[] {
	return can.readSettings ? ["general", "widget", "addresses", "members"] : ["general"];
}

/** The caller's rights on a project in a few words: "Reports: read and write · Settings: read". */
export function rightsSummary(rights: Rights, role: Role): string {
	const { access } = messages;
	if (role === "admin") return messages.projects.adminRights;
	// The areas in the order of the messages, without importing `accessAreas`, whose module bundles Zod.
	const held = (Object.keys(access.areas) as AccessArea[]).filter((area) => rights[area] !== "none");
	if (held.length === 0) return access.noRights;
	return held.map((area) => `${access.areas[area]}: ${access.levels[rights[area]]}`).join(" · ");
}

/** The two ways to add the widget to a site, its `endpoint` filled in; `version` pins the CDN build. */
export function widgetSnippets(endpoint: string, version: string): { npm: string; script: string } {
	const init = `FixThisPlz.init({ endpoint: ${JSON.stringify(endpoint)} });`;
	const cdn = `https://cdn.jsdelivr.net/npm/@fixthisplz/widget@${version}/dist/cdn/index.js`;
	return {
		npm: `npm install @fixthisplz/widget\n\nimport { FixThisPlz } from "@fixthisplz/widget";\n\n${init}`,
		script: `<script type="module">\n\timport { FixThisPlz } from ${JSON.stringify(cdn)};\n\t${init}\n</script>`,
	};
}

/** A name as the project picker compares it: lowercase, without accents. */
function searchable(name: string): string {
	return name
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase();
}

/** The projects a picker offers: those not in `excluded` whose name contains `typed` (case and accents ignored). */
export function projectsToPick(projects: Project[], excluded: number[], typed: string): Project[] {
	const wanted = searchable(typed.trim());
	return projects.filter((project) => !excluded.includes(project.id) && searchable(project.name).includes(wanted));
}

/** Whether the text typed to confirm a deletion is the project's name. */
export function matchesProjectName(typed: string, name: string): boolean {
	return typed.trim() === name;
}
