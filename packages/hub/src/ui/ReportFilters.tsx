import { reportProjects, trackerLabel } from "./inbox.js";
import { messages } from "./messages.js";
import { Pill } from "./Pill.js";
import { ProjectPicker } from "./ProjectPicker.js";
import { useProjects } from "./project-queries.js";
import { type ListFilters, toggleStatus, UNASSIGNED } from "./report-list.js";
import { useAssignees, usePriorities, useStatuses } from "./report-queries.js";
import { SearchSelect } from "./SearchSelect.js";
import { Select } from "./Select.js";
import { assigneesInAny } from "./selection.js";
import { trackerOptions } from "./TrackerLabel.js";
import { valueEntry, valuesOf } from "./tracker-values.js";

const text = messages.reportList;
const reports = messages.reports;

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
	const unlisted =
		value !== null && value !== UNASSIGNED && !assignees.some(({ id }) => id === value)
			? [{ value, label: lists ? reports.otherAssignee : messages.loading }]
			: [];
	return (
		<SearchSelect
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

/** The projects whose reports the user reads, by id: what names every project's statuses and priorities. */
function useProjectsById() {
	return new Map(reportProjects(useProjects().data ?? []).map((project) => [project.id, project]));
}

/**
 * The status filter (any of several): with a project filtered, chips of its statuses (`aria-pressed`); without one, a
 * `SearchSelect` of every project's ("Shop - Fixed"), those chosen as removable `Pill`s after it.
 */
export function StatusFilter({ filters, onChange }: { filters: ListFilters; onChange: (statuses: string[]) => void }) {
	const statuses = useStatuses().data ?? [];
	const projectsById = useProjectsById();
	const legend = messages.reportList.statusFilter;

	if (filters.project !== null) {
		return (
			<fieldset className="chips">
				<legend className="sr">{legend}</legend>
				<button
					type="button"
					className="chip"
					aria-pressed={filters.statuses.length === 0}
					onClick={() => onChange([])}
				>
					{reports.anyStatus}
				</button>
				{valuesOf(statuses, filters.project).map((status) => (
					<button
						key={status.key}
						type="button"
						className="chip"
						aria-pressed={filters.statuses.includes(status.key)}
						onClick={() => onChange(toggleStatus(filters.statuses, status.key))}
					>
						{trackerLabel(status, messages.statuses)}
					</button>
				))}
			</fieldset>
		);
	}

	const options = trackerOptions(statuses, "status", projectsById);
	// A chosen value the hub no longer lists, or a bare key from an older address, keeps a name.
	const nameOf = (value: string) => {
		const option = options.find((choice) => choice.value === value);
		if (option) return option.label;
		const entry = valueEntry(statuses, value, null);
		return entry ? trackerLabel(entry, messages.statuses) : value;
	};
	return (
		<div className="filter status-filter">
			<SearchSelect
				label={legend}
				hideLabel
				placeholder={filters.statuses.length === 0 ? reports.anyStatus : reports.addStatus}
				options={options}
				excluded={filters.statuses}
				allChosen={reports.allStatusesChosen}
				onPick={(value) => onChange([...filters.statuses, value])}
			/>
			{filters.statuses.length > 0 ? (
				<ul className="pills" aria-label={reports.chosenStatuses}>
					{filters.statuses.map((value) => (
						<Pill
							key={value}
							removeLabel={reports.removeStatus(nameOf(value))}
							onRemove={() => onChange(filters.statuses.filter((status) => status !== value))}
						>
							{nameOf(value)}
						</Pill>
					))}
				</ul>
			) : null}
		</div>
	);
}

/**
 * The priority filter (one): with a project filtered, a plain `Select` of its priorities; without one, a
 * `SearchSelect` of every project's ("Shop - High"). Any priority comes first in both.
 */
export function PriorityFilter({
	filters,
	onChange,
}: {
	filters: ListFilters;
	onChange: (priority: string | null) => void;
}) {
	const priorities = usePriorities().data ?? [];
	const projectsById = useProjectsById();
	const any = { value: "", label: reports.anyPriority };
	const common = { className: "filter", label: reports.priority, hideLabel: true, value: filters.priority ?? "" };
	const change = (priority: string) => onChange(priority || null);
	return filters.project === null ? (
		<SearchSelect
			{...common}
			options={[any, ...trackerOptions(priorities, "priority", projectsById)]}
			onChange={change}
		/>
	) : (
		<Select
			{...common}
			options={[any, ...trackerOptions(valuesOf(priorities, filters.project), "priority")]}
			onChange={change}
		/>
	);
}
