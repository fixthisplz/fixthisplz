import type { Priority, Status } from "../shared/reports.js";
import { trackerLabel } from "./inbox.js";
import { messages } from "./messages.js";
import type { SelectOption } from "./Select.js";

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

/** The hub's priorities as `Select` options, each with its square dot. */
export function priorityOptions(priorities: Priority[]): SelectOption[] {
	return priorities.map((priority) => ({
		value: priority.key,
		label: trackerLabel(priority, messages.priorities),
		icon: <span className={`dot square dot-${priority.color}`} aria-hidden="true" />,
	}));
}
