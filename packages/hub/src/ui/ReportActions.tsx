import { useState } from "react";
import { CancelButton, Dialog } from "./Dialog.js";
import { FormAlert } from "./FormAlert.js";
import { messages } from "./messages.js";
import { UNASSIGNED } from "./report-list.js";
import { type BulkAction, useAssignees, usePriorities, useStatuses } from "./report-queries.js";
import { SearchSelect } from "./SearchSelect.js";
import { Select } from "./Select.js";
import { trackerOptions } from "./TrackerLabel.js";
import { valuesOf } from "./tracker-values.js";

const text = messages.reports.bulk;

/**
 * The actions on `count` reports: with their one `projectId`, its statuses and priorities (plain `Select`s) and who
 * writes its reports (a `SearchSelect`, Nobody first), each applying at once; without one (reports of several
 * projects), only Delete. Delete asks first, in a `Dialog` that stays open, showing `error`, until `run` settles.
 * While `busy` (a change saving), other picks are ignored. `error` shows under the actions while no dialog is open.
 */
export function ReportActions({
	projectId,
	count,
	assignLabel,
	disabled = false,
	busy,
	error,
	run,
	className,
}: {
	projectId: number | null;
	count: number;
	assignLabel: string;
	disabled?: boolean;
	busy: boolean;
	error: Error | null;
	/** Applies an action; rejects when the hub refuses it. */
	run: (action: BulkAction) => Promise<unknown>;
	className: string;
}) {
	const [confirming, setConfirming] = useState(false);
	const allStatuses = useStatuses().data;
	const allPriorities = usePriorities().data;
	const statuses = projectId === null ? [] : valuesOf(allStatuses, projectId);
	const priorities = projectId === null ? [] : valuesOf(allPriorities, projectId);
	const [assignees = []] = useAssignees(projectId === null ? [] : [projectId]) ?? [];

	function apply(action: BulkAction): void {
		if (busy) return;
		// The refusal shows as `error`; only a deletion's dialog waits for the outcome.
		run(action).then(
			() => setConfirming(false),
			() => {},
		);
	}

	return (
		<>
			<div className={className}>
				{projectId === null ? null : (
					<>
						<Select
							className="filter"
							label={text.status}
							hideLabel
							disabled={disabled}
							value=""
							options={[{ value: "", label: text.statusPlaceholder }, ...trackerOptions(statuses, "status")]}
							onChange={(value) => apply({ action: "status", value })}
						/>
						<Select
							className="filter"
							label={text.priority}
							hideLabel
							disabled={disabled}
							value=""
							options={[{ value: "", label: text.priorityPlaceholder }, ...trackerOptions(priorities, "priority")]}
							onChange={(value) => apply({ action: "priority", value })}
						/>
						<SearchSelect
							className="filter"
							label={assignLabel}
							hideLabel
							disabled={disabled}
							placeholder={text.assigneePlaceholder}
							value=""
							options={[
								{ value: UNASSIGNED, label: text.nobody },
								...assignees.map((person) => ({ value: person.id, label: person.name })),
							]}
							onChange={(value) => apply({ action: "assignee", value: value === UNASSIGNED ? null : value })}
						/>
					</>
				)}
				<button type="button" className="btn danger" disabled={disabled} onClick={() => setConfirming(true)}>
					{text.delete}
				</button>
			</div>
			{confirming ? null : <FormAlert error={error} />}
			{confirming ? (
				<Dialog title={text.deleteTitle(count)} onClose={() => setConfirming(false)}>
					<p className="warning">{text.deleteBody}</p>
					<FormAlert error={error} />
					<div className="actions">
						<button type="button" className="btn danger" disabled={busy} onClick={() => apply({ action: "delete" })}>
							{busy ? text.deleting : text.deleteSubmit}
						</button>
						<CancelButton onClick={() => setConfirming(false)} />
					</div>
				</Dialog>
			) : null}
		</>
	);
}
