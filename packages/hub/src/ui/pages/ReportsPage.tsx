import { useSearchParams } from "react-router";
import { reportSorts } from "../../shared/inbox.js";
import { DateRange } from "../DateRange.js";
import { trackerLabel } from "../inbox.js";
import { messages } from "../messages.js";
import { EmptyReports, ReportBrowser, ReportRows } from "../ReportBrowser.js";
import { ProjectFilter } from "../ReportFilters.js";
import {
	isListFiltered,
	type ListFilters,
	listSearch,
	NO_LIST_FILTERS,
	parseListFilters,
	toggleStatus,
} from "../report-list.js";
import { useListReports, usePriorities, useStatuses } from "../report-queries.js";
import { Select } from "../Select.js";
import { priorityOptions } from "../TrackerLabel.js";

const text = messages.reports;

/**
 * Spec §9: every report the user reads, whatever its status, filtered by project, statuses, priority and the days
 * received, in the order chosen; the filters are kept in the address. Search, bulk actions and the assignee filter
 * come with the tracker (spec §14 step 4).
 */
export function ReportsPage() {
	const [search, setSearch] = useSearchParams();
	const filters = parseListFilters(search);
	const query = listSearch(filters);
	const setFilters = (next: ListFilters) => setSearch(new URLSearchParams(listSearch(next)));
	const reports = useListReports(filters);

	return (
		<ReportBrowser
			title={text.title}
			basePath="/reports"
			search={query}
			backLabel={text.back}
			filters={<Filters filters={filters} onChange={setFilters} />}
		>
			<ReportRows
				reports={reports}
				basePath="/reports"
				search={query}
				label={text.listLabel}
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
	const statuses = useStatuses().data ?? [];
	const priorities = usePriorities().data ?? [];

	return (
		<div className="filters">
			<ProjectFilter value={filters.project} onChange={(project) => onChange({ ...filters, project })} />
			<Select
				className="filter"
				label={text.priority}
				hideLabel
				value={filters.priority ?? ""}
				options={[{ value: "", label: text.anyPriority }, ...priorityOptions(priorities)]}
				onChange={(priority) => onChange({ ...filters, priority: priority || null })}
			/>
			<Select
				className="filter"
				label={text.sort}
				hideLabel
				value={filters.sort}
				options={reportSorts.map((sort) => ({ value: sort, label: text.sorts[sort] }))}
				onChange={(sort) => onChange({ ...filters, sort: reportSorts.find((key) => key === sort) ?? "newest" })}
			/>
			<DateRange
				label={text.received}
				fromLabel={text.from}
				toLabel={text.to}
				from={filters.from}
				to={filters.to}
				onChange={(range) => onChange({ ...filters, ...range })}
			/>
			<fieldset className="chips">
				<legend className="sr">{messages.reportList.statusFilter}</legend>
				<button
					type="button"
					className="chip"
					aria-pressed={filters.statuses.length === 0}
					onClick={() => onChange({ ...filters, statuses: [] })}
				>
					{text.anyStatus}
				</button>
				{statuses.map((status) => (
					<button
						key={status.key}
						type="button"
						className="chip"
						aria-pressed={filters.statuses.includes(status.key)}
						onClick={() => onChange({ ...filters, statuses: toggleStatus(filters.statuses, status.key) })}
					>
						{trackerLabel(status, messages.statuses)}
					</button>
				))}
			</fieldset>
		</div>
	);
}
