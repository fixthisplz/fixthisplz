import { reportProjects } from "./inbox.js";
import { messages } from "./messages.js";
import { ProjectPicker } from "./ProjectPicker.js";
import { useProjects } from "./project-queries.js";
import { UNASSIGNED } from "./report-list.js";
import { useAssignees } from "./report-queries.js";
import { Select } from "./Select.js";
import { assigneesInAny } from "./selection.js";

const text = messages.reportList;

/** The project filter of the reports' filter bar: all projects, or one whose reports the user reads, by search. */
export function ProjectFilter({
	value,
	onChange,
}: {
	value: number | null;
	onChange: (project: number | null) => void;
}) {
	return (
		<div className="filter">
			<ProjectPicker
				label={text.project}
				hideLabel
				projects={reportProjects(useProjects().data ?? [])}
				value={value}
				allLabel={text.allProjects}
				onChange={onChange}
			/>
		</div>
	);
}

/**
 * The assignee filter: anyone, nobody (`UNASSIGNED`), or one person who can be given the reports of `project`, or of
 * any project the user reads when null. A chosen person not among them (another project's, or while the lists load)
 * stays shown as such, so the control never reads "anyone" while the reports are filtered.
 */
export function AssigneeFilter({
	project,
	value,
	onChange,
}: {
	project: number | null;
	value: string | null;
	onChange: (assignee: string | null) => void;
}) {
	const readable = reportProjects(useProjects().data ?? []).map(({ id }) => id);
	const lists = useAssignees(project === null ? readable : [project]);
	const assignees = assigneesInAny(lists ?? []);
	const reports = messages.reports;
	const unlisted =
		value !== null && value !== UNASSIGNED && !assignees.some(({ id }) => id === value)
			? [{ value, label: lists ? reports.otherAssignee : messages.loading }]
			: [];
	return (
		<Select
			className="filter"
			label={reports.assignee}
			hideLabel
			value={value ?? ""}
			options={[
				{ value: "", label: reports.anyAssignee },
				{ value: UNASSIGNED, label: reports.unassigned },
				...assignees.map((person) => ({ value: person.id, label: person.name })),
				...unlisted,
			]}
			onChange={(assignee) => onChange(assignee || null)}
		/>
	);
}
