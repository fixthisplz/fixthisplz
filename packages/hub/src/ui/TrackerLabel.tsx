import type { Project } from "../shared/projects.js";
import type { Priority, Status } from "../shared/reports.js";
import { trackerLabel } from "./inbox.js";
import { messages } from "./messages.js";
import type { SelectOption } from "./Select.js";
import { scopedValues } from "./tracker-values.js";

function TrackerLabel({
	value,
	entries,
	names,
	className,
}: {
	value: string;
	entries: (Status | Priority)[] | undefined;
	names: Record<string, string>;
	className: string;
}) {
	const entry = entries?.find(({ key }) => key === value);
	return (
		<span className={className}>
			{/* Grey until the hub's list arrives, or for a key it no longer has. */}
			<span className={`dot dot-${entry?.color ?? "grey"}`} aria-hidden="true" />
			{trackerLabel(entry ?? { key: value, label: null }, names)}
		</span>
	);
}

/** A report's status: a round dot in the status's colour and its name. */
export function StatusLabel({ status, statuses }: { status: string; statuses: Status[] | undefined }) {
	return <TrackerLabel value={status} entries={statuses} names={messages.statuses} className="tracker status" />;
}

/** A report's priority: a square dot in the priority's colour and its name. */
export function PriorityLabel({ priority, priorities }: { priority: string; priorities: Priority[] | undefined }) {
	return (
		<TrackerLabel value={priority} entries={priorities} names={messages.priorities} className="tracker priority" />
	);
}

/**
 * Statuses (round dots) or priorities (square dots) as options, each with its dot: one project's valued by their keys,
 * or with `projectsById` every project's, valued `{projectId}:{key}` and named "Project - Value" (`scopedValues()`).
 */
export function trackerOptions(
	entries: (Status | Priority)[],
	kind: "status" | "priority",
	projectsById?: Map<number, Project>,
): SelectOption[] {
	const names = kind === "status" ? messages.statuses : messages.priorities;
	const icon = (color: string) => (
		<span className={`dot${kind === "priority" ? " square" : ""} dot-${color}`} aria-hidden="true" />
	);
	if (projectsById) {
		return scopedValues(entries, projectsById, names).map(({ value, label, entry }) => ({
			value,
			label,
			icon: icon(entry.color),
		}));
	}
	return entries.map((entry) => ({ value: entry.key, label: trackerLabel(entry, names), icon: icon(entry.color) }));
}
