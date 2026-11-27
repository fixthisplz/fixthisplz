import { Link, useSearchParams } from "react-router";
import { type AuditEntry, auditGroups, SYSTEM_ACTOR } from "../../shared/audit.js";
import { type AuditViewFilters, auditEntryText, auditSearch, auditWho, parseAuditFilters } from "../audit.js";
import { useAudit } from "../audit-queries.js";
import { DateRange } from "../DateRange.js";
import { FormAlert } from "../FormAlert.js";
import { formatDateTime } from "../format.js";
import { messages } from "../messages.js";
import { ProjectFilter } from "../ReportFilters.js";
import { SearchSelect } from "../SearchSelect.js";
import { Select } from "../Select.js";
import { AdminSettingsPane } from "../SettingsScreen.js";
import { usePrivacySettings } from "../settings-queries.js";
import { useTeam } from "../team-queries.js";

const text = messages.audit;
const groupOptions = [
	{ value: "", label: text.allGroups },
	...auditGroups.map((group) => ({ value: group, label: text.groups[group] })),
];

/** Spec §9, §11.4: Settings → Audit (admin), who did what and when, filtered, 50 entries at a time. */
export function AuditSettingsPage() {
	return (
		<AdminSettingsPane title={text.title} intro={text.intro}>
			<AuditRetention />
			<AuditLog />
		</AdminSettingsPane>
	);
}

/** How long entries are kept, with a link to where it is set. */
function AuditRetention() {
	const days = usePrivacySettings().data?.auditKeptDays;
	if (days === undefined) return null;
	return (
		<p className="hint">
			{days === null ? text.keptForever : text.kept(days)} <Link to="/settings/privacy">{text.changeRetention}</Link>
		</p>
	);
}

function AuditLog() {
	const [search, setSearch] = useSearchParams();
	const filters = parseAuditFilters(search);
	const audit = useAudit(filters);
	const entries = audit.data?.pages.flatMap((page) => page.entries) ?? [];
	const filtered = Object.values(filters).some((value) => value !== null);
	const change = (changed: Partial<AuditViewFilters>) =>
		setSearch(new URLSearchParams(auditSearch({ ...filters, ...changed })), { replace: true });

	return (
		<>
			<AuditFilters filters={filters} onChange={change} />
			<FormAlert error={audit.error} />
			{audit.isPending ? <p className="muted">{messages.loading}</p> : null}
			{audit.data && entries.length === 0 ? (
				<p className="muted">{filtered ? text.emptyFiltered : text.empty}</p>
			) : null}
			{entries.length > 0 ? (
				<div className="table-wrap">
					<table className="team audit" aria-label={text.title}>
						<thead>
							<tr>
								<th scope="col">{text.when}</th>
								<th scope="col">{text.who}</th>
								<th scope="col">{text.what}</th>
								<th scope="col">{text.project}</th>
							</tr>
						</thead>
						<tbody>
							{entries.map((entry) => (
								<AuditRow key={entry.id} entry={entry} />
							))}
						</tbody>
					</table>
				</div>
			) : null}
			{audit.hasNextPage ? (
				<div className="actions">
					<button
						type="button"
						className="btn"
						disabled={audit.isFetchingNextPage}
						onClick={() => void audit.fetchNextPage()}
					>
						{text.showMore}
					</button>
				</div>
			) : null}
		</>
	);
}

/** The kind, the person (or System), the project and the dates, all in the address. */
function AuditFilters({
	filters,
	onChange,
}: {
	filters: AuditViewFilters;
	onChange: (changed: Partial<AuditViewFilters>) => void;
}) {
	const team = useTeam().data ?? [];
	const people = [
		{ value: "", label: text.everyone },
		{ value: SYSTEM_ACTOR, label: text.system },
		...team.map((person) => ({ value: person.id, label: person.name })),
	];
	return (
		<fieldset className="audit-filters">
			<legend className="sr">{text.filters}</legend>
			<Select
				className="filter"
				label={text.group}
				hideLabel
				value={filters.group ?? ""}
				options={groupOptions}
				onChange={(group) => onChange({ group: auditGroups.find((known) => known === group) ?? null })}
			/>
			<SearchSelect
				className="filter"
				label={text.person}
				hideLabel
				value={filters.actor ?? ""}
				options={people}
				onChange={(actor) => onChange({ actor: actor || null })}
			/>
			<ProjectFilter value={filters.project} onChange={(project) => onChange({ project })} />
			<DateRange
				label={text.dates}
				fromLabel={text.from}
				toLabel={text.to}
				from={filters.from}
				to={filters.to}
				onChange={onChange}
			/>
		</fieldset>
	);
}

/** One entry: when, who, what with its details, and the project. */
function AuditRow({ entry }: { entry: AuditEntry }) {
	const { what, detail } = auditEntryText(entry);
	const project = entry.project
		? entry.project.id === null
			? text.deletedProject(entry.project.name)
			: entry.project.name
		: text.noProject;
	return (
		<tr>
			<td data-label={text.when}>
				<time dateTime={entry.at}>{formatDateTime(entry.at)}</time>
			</td>
			<td data-label={text.who}>{auditWho(entry)}</td>
			<td className="audit-what">
				{what}
				{detail ? <span className="hint">{detail}</span> : null}
			</td>
			<td data-label={text.project}>{project}</td>
		</tr>
	);
}
