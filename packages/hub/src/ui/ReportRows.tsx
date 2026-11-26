import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { Link } from "react-router";
import type { Project } from "../shared/projects.js";
import type { Priority, ReportSummary, Status } from "../shared/reports.js";
import { ProjectDot } from "./ColorField.js";
import { useFocusHandoff } from "./focus-handoff.js";
import { formatAge, formatDateTime } from "./format.js";
import { inboxEmptyState, nextRowIndex, pagePath } from "./inbox.js";
import { errorMessage, messages } from "./messages.js";
import { useProjects } from "./project-queries.js";
import { useOpenReportId } from "./ReportBrowser.js";
import { ReportMenu } from "./ReportMenu.js";
import { usePriorities, useStatuses } from "./report-queries.js";
import { useMe } from "./session.js";
import { PriorityLabel, StatusLabel } from "./TrackerLabel.js";
import { valuesOf } from "./tracker-values.js";

const text = messages.reportList;

/**
 * How rows can be chosen for a bulk action: those `isSelectable` get a box before their link; `onToggle` gets the
 * row's new state and whether Shift was held (a range).
 */
export interface RowSelection {
	isSelectable: (report: ReportSummary) => boolean;
	selected: ReadonlySet<number>;
	onToggle: (id: number, checked: boolean, range: boolean) => void;
}

/**
 * The rows of a page-by-page report query, with its loading and error states, `empty` when it finds none, and
 * *Show more* while there are further pages; with `selection`, a box on each row that can be chosen.
 */
export function ReportRows({
	reports,
	basePath,
	search,
	label,
	empty,
	selection,
}: {
	reports: UseInfiniteQueryResult<ReportSummary[]>;
	basePath: string;
	search: string;
	/** The list's accessible name. */
	label: string;
	empty: ReactNode;
	selection?: RowSelection;
}) {
	const projects = useProjects();
	const statuses = useStatuses().data;
	const priorities = usePriorities().data;

	if (reports.isPending || projects.isPending) return <p className="muted list-note">{messages.loading}</p>;
	if (reports.isError || projects.isError) {
		return (
			<div className="list-note">
				<p className="alert">{errorMessage(reports.error ?? projects.error)}</p>
				<button type="button" className="btn" onClick={() => void reports.refetch()}>
					{messages.retry}
				</button>
			</div>
		);
	}
	if (reports.data.length === 0) return empty;

	return (
		<>
			<RowList
				reports={reports.data}
				linkTo={(id) => `${basePath}/${id}${search}`}
				label={label}
				projectsById={new Map(projects.data.map((project) => [project.id, project]))}
				statuses={statuses}
				priorities={priorities}
				selection={selection}
			/>
			{reports.hasNextPage ? (
				<p className="list-note">
					<button
						type="button"
						className="btn"
						disabled={reports.isFetchingNextPage}
						onClick={() => void reports.fetchNextPage()}
					>
						{reports.isFetchingNextPage ? text.loadingMore : text.showMore}
					</button>
				</p>
			) : null}
		</>
	);
}

/**
 * What an empty list says: without a project whose reports the user reads, how to get one; with filters, that nothing
 * matches and a way to clear them; else `nothing` and how to connect a site.
 */
export function EmptyReports({
	filtered,
	onClear,
	nothing,
	noMatch,
	clearFilters,
}: {
	filtered: boolean;
	onClear: () => void;
	nothing: string;
	noMatch: string;
	clearFilters: string;
}) {
	const me = useMe();
	const state = inboxEmptyState({ projects: useProjects().data ?? [], filtered, isAdmin: me.user.role === "admin" });
	switch (state.kind) {
		case "noProjectAdmin":
			return (
				<div className="list-note">
					<p>{text.noProjectAdmin}</p>
					<Link to="/projects">{text.createProject}</Link>
				</div>
			);
		case "noProjectMember":
			return <p className="list-note muted">{text.noProjectMember}</p>;
		case "noMatch":
			return (
				<div className="list-note">
					<p>{noMatch}</p>
					<button type="button" className="btn" onClick={onClear}>
						{clearFilters}
					</button>
				</div>
			);
		case "nothingToTriage":
			return (
				<div className="list-note">
					<p>{nothing}</p>
					<Link to={state.widgetLink}>{text.connectSite}</Link>
				</div>
			);
	}
}

/**
 * The rows as links in one tab stop: Up, Down, Home and End move the focus between them, Enter opens the focused one
 * (a link's own behaviour); the open one is marked current. Each row's ⋮ menu (`ReportMenu`), on the reports the user
 * writes, sits after its link, never inside it.
 */
function RowList({
	reports,
	linkTo,
	label,
	projectsById,
	statuses,
	priorities,
	selection,
}: {
	reports: ReportSummary[];
	linkTo: (id: number) => string;
	label: string;
	projectsById: Map<number, Project>;
	statuses: Status[] | undefined;
	priorities: Priority[] | undefined;
	selection: RowSelection | undefined;
}) {
	const openId = useOpenReportId();
	const list = useRef<HTMLUListElement>(null);
	const [focusedId, setFocusedId] = useState<number | null>(null);
	const has = (id: number | null) => reports.some((report) => report.id === id);
	const tabStop = has(focusedId) ? focusedId : has(openId) ? openId : reports[0]?.id;
	const now = new Date();

	function move(event: KeyboardEvent<HTMLUListElement>): void {
		if (!(event.target instanceof HTMLAnchorElement)) return;
		const links = Array.from(list.current?.querySelectorAll<HTMLAnchorElement>("a.row") ?? []);
		const index = links.indexOf(event.target);
		const next = nextRowIndex(index, event.key, links.length);
		if (next === null) return;
		event.preventDefault();
		links[next]?.focus();
	}

	return (
		<>
			<p className="sr" id="rows-hint">
				{text.listHint}
			</p>
			<ul className="rows" ref={list} aria-label={label} aria-describedby="rows-hint" onKeyDown={move}>
				{reports.map((report) => {
					const project = projectsById.get(report.projectId);
					const projectName = project?.name ?? messages.team.unknownProject(report.projectId);
					const selectable = selection?.isSelectable(report) ?? false;
					return (
						<RowItem key={report.id}>
							{selection ? (
								<span className="row-check">
									{selectable ? (
										<input
											type="checkbox"
											aria-label={messages.reports.bulk.selectReport(report.number)}
											checked={selection.selected.has(report.id)}
											onChange={(event) =>
												selection.onToggle(
													report.id,
													event.currentTarget.checked,
													(event.nativeEvent as MouseEvent).shiftKey === true,
												)
											}
										/>
									) : null}
								</span>
							) : null}
							<Link
								className={report.status === "new" ? "row is-new" : "row"}
								to={linkTo(report.id)}
								aria-current={report.id === openId ? "true" : undefined}
								tabIndex={report.id === tabStop ? 0 : -1}
								data-report={report.id}
								onFocus={() => setFocusedId(report.id)}
							>
								<span className="unread" aria-hidden="true" />
								<span className="headline">
									<span className="num">#{report.number}</span>
									<span className="title">{report.excerpt}</span>
								</span>
								<span className="meta">
									<StatusLabel status={report.status} statuses={valuesOf(statuses, report.projectId)} />
									<PriorityLabel priority={report.priority} priorities={valuesOf(priorities, report.projectId)} />
									<span className="row-project">
										{project ? <ProjectDot color={project.color} /> : null}
										<span className="row-project-name" title={projectName}>
											{projectName}
										</span>
									</span>
									<span className="row-page">{pagePath(report.pageUrl)}</span>
									<time dateTime={report.createdAt} title={formatDateTime(report.createdAt)}>
										{formatAge(report.createdAt, now)}
									</time>
									{report.hasScreenshot ? <ScreenshotMark /> : null}
								</span>
							</Link>
							{project?.rights.reports === "write" ? <ReportMenu report={report} /> : null}
						</RowItem>
					);
				})}
			</ul>
		</>
	);
}

// A row's item: when it leaves the list holding the focus (a change from its ⋮ menu took it out of the filters), the
// focus goes to the next row, or the previous one for the last.
function RowItem({ children }: { children: ReactNode }) {
	const item = useRef<HTMLLIElement>(null);
	useFocusHandoff(item, (element) =>
		(element.nextElementSibling ?? element.previousElementSibling)?.querySelector<HTMLElement>("a.row"),
	);
	return (
		<li className="row-item" ref={item}>
			{children}
		</li>
	);
}

function ScreenshotMark() {
	return (
		<span className="row-shot" title={text.screenshot}>
			<svg
				width="14"
				height="14"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				aria-hidden="true"
			>
				<path d="M4 8h3l2-3h6l2 3h3v11H4z" />
				<circle cx="12" cy="13" r="3.5" />
			</svg>
			<span className="sr">{text.screenshot}</span>
		</span>
	);
}
