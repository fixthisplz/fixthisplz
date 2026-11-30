import { useSearchParams } from "react-router";
import { INBOX_STATUSES } from "../../shared/inbox.js";
import { type InboxFilters, inboxSearch, parseInboxFilters } from "../inbox.js";
import { messages } from "../messages.js";
import { ReportBrowser } from "../ReportBrowser.js";
import { ProjectFilter } from "../ReportFilters.js";
import { EmptyReports, ReportRows } from "../ReportRows.js";
import { useInboxReports } from "../report-queries.js";
import { Tip } from "../Tip.js";

const text = messages.inbox;
const NO_FILTERS: InboxFilters = { project: null, status: null };

/** Spec §9: the reports to triage across the projects the user reads, filtered by project and status. */
export function InboxPage() {
	const [search, setSearch] = useSearchParams();
	const filters = parseInboxFilters(search);
	const query = inboxSearch(filters);
	const setFilters = (next: InboxFilters) => setSearch(new URLSearchParams(inboxSearch(next)));
	const reports = useInboxReports(filters);

	return (
		<ReportBrowser
			title={text.title}
			basePath="/inbox"
			search={query}
			backLabel={text.back}
			invite={messages.reportList.chooseReport}
			filters={<Filters filters={filters} onChange={setFilters} />}
		>
			{reports.data?.some((report) => report.status === "new") ? <Tip id="triage-first" /> : null}
			<ReportRows
				reports={reports}
				basePath="/inbox"
				search={query}
				label={text.listLabel}
				empty={
					<EmptyReports
						filtered={filters.project !== null || filters.status !== null}
						onClear={() => setFilters(NO_FILTERS)}
						nothing={text.nothingToTriage}
						noMatch={text.noMatch}
						clearFilters={text.clearFilters}
					/>
				}
			/>
		</ReportBrowser>
	);
}

function Filters({ filters, onChange }: { filters: InboxFilters; onChange: (filters: InboxFilters) => void }) {
	const statusChoices = [null, ...INBOX_STATUSES];

	return (
		<div className="filters">
			<ProjectFilter value={filters.project} onChange={(project) => onChange({ ...filters, project })} />
			<fieldset className="chips">
				<legend className="sr">{messages.reportList.statusFilter}</legend>
				{statusChoices.map((status) => (
					<button
						key={status ?? "all"}
						type="button"
						className="chip"
						aria-pressed={filters.status === status}
						onClick={() => onChange({ ...filters, status })}
					>
						{status === null ? text.allStatuses : messages.statuses[status]}
					</button>
				))}
			</fieldset>
		</div>
	);
}
