import type { Project } from "../shared/projects.js";
import { trackerLabel } from "./inbox.js";
import { messages } from "./messages.js";

/** A status or a priority: both belong to one project. */
interface TrackerValue {
	projectId: number;
	key: string;
	label: string | null;
	position: number;
}

/** One project's statuses or priorities, in their order; none until the hub's lists arrive. */
export function valuesOf<T extends TrackerValue>(entries: T[] | undefined, projectId: number): T[] {
	return (entries ?? []).filter((entry) => entry.projectId === projectId);
}

/** How the API names one project's value among every project's: `{projectId}:{key}`. */
export const valueToken = (entry: { projectId: number; key: string }) => `${entry.projectId}:${entry.key}`;

/**
 * Every project's values as choices: valued `{projectId}:{key}`, named "Project - Value" (`names` give a value's own
 * name), by project name then position.
 */
export function scopedValues<T extends TrackerValue>(
	entries: T[],
	projectsById: Map<number, Project>,
	names: Record<string, string>,
): { value: string; label: string; entry: T }[] {
	const projectName = (id: number) => projectsById.get(id)?.name ?? messages.team.unknownProject(id);
	return entries
		.toSorted(
			(a, b) =>
				projectName(a.projectId).localeCompare(projectName(b.projectId)) ||
				a.projectId - b.projectId ||
				a.position - b.position,
		)
		.map((entry) => ({
			value: valueToken(entry),
			label: messages.reportList.scoped(projectName(entry.projectId), trackerLabel(entry, names)),
			entry,
		}));
}

/**
 * The entry a filter value names: a `{projectId}:{key}` token, or a key of `projectId`'s (of the first project that
 * has it, without one).
 */
export function valueEntry<T extends TrackerValue>(
	entries: T[],
	value: string,
	projectId: number | null,
): T | undefined {
	return entries.find((entry) =>
		value.includes(":")
			? valueToken(entry) === value
			: entry.key === value && (projectId === null || entry.projectId === projectId),
	);
}
