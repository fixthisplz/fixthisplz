import { useNavigate, useSearchParams } from "react-router";
import { listSorts } from "../../shared/inbox.js";
import { BulkBar, useBulkSelection } from "../BulkBar.js";
import { DateRange } from "../DateRange.js";
import { messages } from "../messages.js";
import { useProjects } from "../project-queries.js";
import { ReportBrowser, useOpenReportId } from "../ReportBrowser.js";
import { AssigneeFilter, PriorityFilter, ProjectFilter, StatusFilter } from "../ReportFilters.js";
import { EmptyReports, ReportRows } from "../ReportRows.js";
import {
	isListFiltered,
	type ListFilters,
	listExportUrl,
	listSearch,
	NO_LIST_FILTERS,
	parseListFilters,
	withProject,
} from "../report-list.js";
import { useListReports } from "../report-queries.js";
import { SearchField } from "../SearchField.js";
import { Select } from "../Select.js";
import { ViewSwitch } from "../ViewSwitch.js";

const text = messages.reports;

/**
 * Spec §9: every report the user reads, whatever its status, filtered by project, statuses, priority, assignee and
 * the days received, searched, in the order chosen; the filters and the search are kept in the address, and the
 * export downloads the same reports as CSV. With reports: write on a project, its rows can be chosen for a bulk
 * deletion once confirmed, or, with that project filtered, a change of status, priority or assignee; each row has
 * the same actions in its ⋮ menu. Changing the filters drops the choice, except choosing a project from the bulk bar,
 * which sets the project filter and keeps that project's chosen reports.
 */
export function ReportsPage() {
	const [search, setSearch] = useSearchParams();
	const navigate = useNavigate();
	const openId = useOpenReportId();
	const filters = parseListFilters(search);
	const query = listSearch(filters);
	const setFilters = (next: ListFilters, replace = false) =>
		setSearch(new URLSearchParams(listSearch(next)), { replace });
	const reports = useListReports(filters);
	const projects = useProjects().data ?? [];
	const writableProjects = projects.filter(({ rights }) => rights.reports === "write");
	const writable = new Set(writableProjects.map(({ id }) => id));
	const canWrite = writable.size > 0;

	const choosable = (reports.data ?? []).filter((report) => writable.has(report.projectId));
	const selection = useBulkSelection(query, choosable);

	return (
		<ReportBrowser
			title={text.title}
			basePath="/reports"
			search={query}
			backLabel={text.back}
			invite={messages.reportList.chooseReport}
			actions={
				<>
					<ViewSwitch current="list" search={query} />
					<SearchField
						label={text.search}
						placeholder={text.searchPlaceholder}
						value={filters.q}
						onChange={(q) => setFilters({ ...filters, q }, true)}
					/>
					<a className="btn" href={listExportUrl(filters)} download title={text.exportHint}>
						{text.exportCsv}
					</a>
				</>
			}
			filters={
				<div className="list-head">
					<Filters filters={filters} onChange={setFilters} />
					{canWrite ? (
						<BulkBar
							projectId={filters.project}
							choosable={choosable}
							chosen={selection.chosen}
							outcome={selection.outcome}
							onChoose={selection.choose}
							onFailed={selection.failed}
							onDeleted={(ids) => {
								if (openId !== null && ids.includes(openId)) navigate(`/reports${query}`);
							}}
							projects={writableProjects}
							onProject={(project, kept) => {
								const next = withProject(filters, project.id);
								const dropped = selection.chosen.length - kept.length;
								selection.carry(listSearch(next), new Set(kept.map(({ id }) => id)), {
									done: text.bulk.narrowed(project.name, kept.length, dropped),
								});
								setFilters(next);
							}}
						/>
					) : null}
				</div>
			}
		>
			<ReportRows
				reports={reports}
				basePath="/reports"
				search={query}
				label={text.listLabel}
				selection={
					canWrite
						? {
								isSelectable: (report) => writable.has(report.projectId),
								selected: selection.selected,
								onToggle: selection.toggle,
							}
						: undefined
				}
				empty={
					<EmptyReports
						filtered={isListFiltered(filters)}
						onClear={() => setFilters({ ...NO_LIST_FILTERS, sort: filters.sort })}
						nothing={text.nothingYet}
						noMatch={text.noMatch}
						clearFilters={text.clearFilters}
					/>
				}
			/>
		</ReportBrowser>
	);
}

function Filters({ filters, onChange }: { filters: ListFilters; onChange: (filters: ListFilters) => void }) {
	return (
		<div className="filters">
			<ProjectFilter value={filters.project} onChange={(project) => onChange(withProject(filters, project))} />
			<PriorityFilter filters={filters} onChange={(priority) => onChange({ ...filters, priority })} />
			<AssigneeFilter
				project={filters.project}
				value={filters.assignee}
				onChange={(assignee) => onChange({ ...filters, assignee })}
			/>
			<Select
				className="filter"
				label={text.sort}
				hideLabel
				value={filters.sort}
				options={listSorts.map((sort) => ({ value: sort, label: text.sorts[sort] }))}
				onChange={(sort) => onChange({ ...filters, sort: listSorts.find((key) => key === sort) ?? "newest" })}
			/>
			<DateRange
				label={text.received}
				fromLabel={text.from}
				toLabel={text.to}
				from={filters.from}
				to={filters.to}
				onChange={(range) => onChange({ ...filters, ...range })}
			/>
			<StatusFilter filters={filters} onChange={(statuses) => onChange({ ...filters, statuses })} />
		</div>
	);
}
