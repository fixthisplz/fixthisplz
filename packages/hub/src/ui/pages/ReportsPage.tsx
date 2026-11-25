import { useLayoutEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { reportSorts } from "../../shared/inbox.js";
import { MAX_BULK_REPORTS } from "../../shared/limits.js";
import type { ReportSummary } from "../../shared/reports.js";
import { Checkbox } from "../Checkbox.js";
import { DateRange } from "../DateRange.js";
import { CancelButton, Dialog } from "../Dialog.js";
import { FormAlert } from "../FormAlert.js";
import { trackerLabel } from "../inbox.js";
import { messages } from "../messages.js";
import { useProjects } from "../project-queries.js";
import { EmptyReports, ReportBrowser, ReportRows, useOpenReportId } from "../ReportBrowser.js";
import { AssigneeFilter, ProjectFilter } from "../ReportFilters.js";
import {
	isListFiltered,
	type ListFilters,
	listExportUrl,
	listSearch,
	NO_LIST_FILTERS,
	parseListFilters,
	toggleStatus,
	UNASSIGNED,
} from "../report-list.js";
import {
	type BulkAction,
	useAssignees,
	useBulkReports,
	useListReports,
	usePriorities,
	useStatuses,
} from "../report-queries.js";
import { SearchField } from "../SearchField.js";
import { Select } from "../Select.js";
import { assigneesInAll, selectRows } from "../selection.js";
import { priorityOptions } from "../TrackerLabel.js";

const text = messages.reports;
const NOTHING_CHOSEN = new Set<number>();

/**
 * The rows chosen for a bulk action, for one set of filters, the row clicked last (Shift's start), and how the last
 * action on them went: any new choice drops that outcome.
 */
interface Selection {
	query: string;
	ids: ReadonlySet<number>;
	anchor: number | null;
	done: string | null;
	error: Error | null;
}

/** How a bulk action went: `done` once it succeeded (the choice is then empty), or its `error`. */
type Outcome = Pick<Selection, "done" | "error">;

const nothingChosen = (query: string): Selection => ({
	query,
	ids: NOTHING_CHOSEN,
	anchor: null,
	done: null,
	error: null,
});

/**
 * Spec §9: every report the user reads, whatever its status, filtered by project, statuses, priority, assignee and
 * the days received, searched, in the order chosen; the filters and the search are kept in the address, and the
 * export downloads the same reports as CSV. With reports: write on a project, its rows can be chosen for a bulk
 * change of status, priority or assignee, or a deletion once confirmed. Changing the filters drops the choice.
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
	const writable = new Set(projects.filter(({ rights }) => rights.reports === "write").map(({ id }) => id));
	const canWrite = writable.size > 0;

	const [selection, setSelection] = useState<Selection>(() => nothingChosen(query));
	// Other filters (or Back) drop the choice for good, so that it does not come back with the filters it was made in.
	let current = selection;
	if (selection.query !== query) {
		current = nothingChosen(query);
		setSelection(current);
	}
	const choosable = (reports.data ?? []).filter((report) => writable.has(report.projectId));
	const chosen = choosable.filter((report) => current.ids.has(report.id));

	function toggle(id: number, checked: boolean, range: boolean): void {
		const rowIds = choosable.map((report) => report.id);
		const ids = selectRows(current.ids, rowIds, id, checked, range ? current.anchor : null);
		setSelection({ ...nothingChosen(query), ids, anchor: id });
	}

	return (
		<ReportBrowser
			title={text.title}
			basePath="/reports"
			search={query}
			backLabel={text.back}
			actions={
				<>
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
							choosable={choosable}
							chosen={chosen}
							outcome={current}
							onChoose={(ids, outcome) => setSelection({ ...nothingChosen(query), ids, ...outcome })}
							onFailed={(error) => setSelection((last) => ({ ...last, done: null, error }))}
							onDeleted={(ids) => {
								if (openId !== null && ids.includes(openId)) navigate(`/reports${query}`);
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
						? { isSelectable: (report) => writable.has(report.projectId), selected: current.ids, onToggle: toggle }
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

const bulkText = text.bulk;

/**
 * The bulk actions on the rows chosen: a box choosing all those shown that can be changed, how many are chosen (or how
 * the last action went), then status, priority and assignee choices that apply at once, and Delete behind a
 * confirmation. One change runs at a time; while it saves, other picks are ignored. After a deletion the focus goes to
 * the count, since the Delete button it came from is disabled with nothing chosen.
 */
function BulkBar({
	choosable,
	chosen,
	outcome: { done, error },
	onChoose,
	onFailed,
	onDeleted,
}: {
	choosable: ReportSummary[];
	chosen: ReportSummary[];
	outcome: Outcome;
	onChoose: (ids: ReadonlySet<number>, outcome?: Partial<Outcome>) => void;
	onFailed: (error: Error) => void;
	onDeleted: (ids: number[]) => void;
}) {
	const bulk = useBulkReports();
	const [confirming, setConfirming] = useState(false);
	const count = useRef<HTMLParagraphElement>(null);
	const focusCount = useRef(false);
	const statuses = useStatuses().data ?? [];
	const priorities = usePriorities().data ?? [];
	const projectIds = [...new Set(chosen.map((report) => report.projectId))];
	const assignees = assigneesInAll(useAssignees(projectIds) ?? []);
	const ids = chosen.map((report) => report.id);
	const allChosen = choosable.length > 0 && chosen.length === choosable.length;
	const usable = chosen.length > 0 && chosen.length <= MAX_BULK_REPORTS;

	// After the render that closed the confirmation: the dialog has given the focus back by then.
	useLayoutEffect(() => {
		if (!focusCount.current) return;
		focusCount.current = false;
		count.current?.focus();
	});

	function run(action: BulkAction): void {
		if (bulk.isPending) return;
		const deleting = action.action === "delete";
		bulk.mutate(
			{ ids, ...action },
			{
				onSuccess: () => {
					setConfirming(false);
					focusCount.current = deleting;
					onChoose(NOTHING_CHOSEN, { done: deleting ? bulkText.deleted(ids.length) : bulkText.changed(ids.length) });
					if (deleting) onDeleted(ids);
				},
				onError: onFailed,
			},
		);
	}

	return (
		<section className="bulk" aria-label={bulkText.label}>
			<Checkbox
				label={bulkText.selectAll(choosable.length)}
				checked={allChosen}
				disabled={choosable.length === 0}
				onChange={(checked) => onChoose(checked ? new Set(choosable.map((report) => report.id)) : NOTHING_CHOSEN)}
			/>
			<p className="bulk-count" role="status" ref={count} tabIndex={-1}>
				{bulk.isPending ? bulkText.saving : (done ?? bulkText.selected(chosen.length))}
			</p>
			<div className="bulk-actions">
				<Select
					className="filter"
					label={bulkText.status}
					hideLabel
					disabled={!usable}
					value=""
					options={[
						{ value: "", label: bulkText.statusPlaceholder },
						...statuses.map((status) => ({ value: status.key, label: trackerLabel(status, messages.statuses) })),
					]}
					onChange={(value) => run({ action: "status", value })}
				/>
				<Select
					className="filter"
					label={bulkText.priority}
					hideLabel
					disabled={!usable}
					value=""
					options={[{ value: "", label: bulkText.priorityPlaceholder }, ...priorityOptions(priorities)]}
					onChange={(value) => run({ action: "priority", value })}
				/>
				<Select
					className="filter"
					label={bulkText.assignee}
					hideLabel
					disabled={!usable}
					value=""
					options={[
						{ value: "", label: bulkText.assigneePlaceholder },
						{ value: UNASSIGNED, label: bulkText.nobody },
						...assignees.map((person) => ({ value: person.id, label: person.name })),
					]}
					onChange={(value) => run({ action: "assignee", value: value === UNASSIGNED ? null : value })}
				/>
				<button type="button" className="btn danger" disabled={!usable} onClick={() => setConfirming(true)}>
					{bulkText.delete}
				</button>
			</div>
			{chosen.length > MAX_BULK_REPORTS ? <p className="alert">{bulkText.tooMany}</p> : null}
			{confirming ? null : <FormAlert error={error} />}
			{confirming ? (
				<Dialog title={bulkText.deleteTitle(ids.length)} onClose={() => setConfirming(false)}>
					<p className="warning">{bulkText.deleteBody}</p>
					<FormAlert error={error} />
					<div className="actions">
						<button
							type="button"
							className="btn danger"
							disabled={bulk.isPending}
							onClick={() => run({ action: "delete" })}
						>
							{bulk.isPending ? bulkText.deleting : bulkText.deleteSubmit}
						</button>
						<CancelButton onClick={() => setConfirming(false)} />
					</div>
				</Dialog>
			) : null}
		</section>
	);
}
