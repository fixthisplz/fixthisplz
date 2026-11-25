import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import type { Project } from "../shared/projects.js";
import type { Priority, ReportSummary, Status } from "../shared/reports.js";
import { ProjectDot } from "./ColorField.js";
import { formatAge, formatDateTime } from "./format.js";
import { inboxEmptyState, nextRowIndex, pagePath } from "./inbox.js";
import { errorMessage, messages } from "./messages.js";
import { useProjects } from "./project-queries.js";
import { ReportPane } from "./ReportPane.js";
import { usePriorities, useStatuses } from "./report-queries.js";
import { Screen } from "./Screen.js";
import { useMe } from "./session.js";
import { PriorityLabel, StatusLabel } from "./TrackerLabel.js";

const text = messages.reportList;

/** The report the address opens (`/inbox/12`), or null. */
export function useOpenReportId(): number | null {
	const { reportId } = useParams();
	const parsed = Number(reportId);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * A screen of reports (the inbox, the list): the filters and rows beside the open report on a wide screen; on a
 * narrow one the list, then the report alone with a way back. Links keep the address's filters (`search`).
 */
export function ReportBrowser({
	title,
	basePath,
	search,
	backLabel,
	filters,
	children,
}: {
	title: string;
	/** `/inbox` or `/reports`: rows link to `<basePath>/<id>`. */
	basePath: string;
	/** The filters' address query, `""` or `?…`. */
	search: string;
	backLabel: string;
	filters: ReactNode;
	/** The rows (`ReportRows`). */
	children: ReactNode;
}) {
	const openId = useOpenReportId();
	const listSide = useRef<HTMLDivElement>(null);
	const reportSide = useRef<HTMLDivElement>(null);
	const lastOpened = useRef<number | null>(null);

	// On a narrow screen the list and the report replace each other: the focus follows to the report, and back to
	// its row. On a wide one both stay in view, so the focus stays in the list for Up and Down.
	useEffect(() => {
		const listHidden = listSide.current?.getClientRects().length === 0;
		if (openId !== null) {
			lastOpened.current = openId;
			if (listHidden) reportSide.current?.focus();
			return;
		}
		const row = listSide.current?.querySelector<HTMLElement>(`[data-report="${lastOpened.current}"]`);
		if (row && document.activeElement === document.body) row.focus();
	}, [openId]);

	return (
		<Screen title={title} className="screen flush">
			<div className="inbox" data-open={openId === null ? undefined : ""}>
				<div className="inbox-list" ref={listSide}>
					{filters}
					{children}
				</div>
				<div className="inbox-report" ref={reportSide} tabIndex={-1}>
					{openId === null ? (
						<p className="muted choose">{text.chooseReport}</p>
					) : (
						<>
							<p className="back inbox-back">
								<Link to={`${basePath}${search}`}>← {backLabel}</Link>
							</p>
							<ReportPane key={openId} reportId={openId} />
						</>
					)}
				</div>
			</div>
		</Screen>
	);
}

/**
 * The rows of a page-by-page report query, with its loading and error states, `empty` when it finds none, and
 * *Show more* while there are further pages.
 */
export function ReportRows({
	reports,
	basePath,
	search,
	label,
	empty,
}: {
	reports: UseInfiniteQueryResult<ReportSummary[]>;
	basePath: string;
	search: string;
	/** The list's accessible name. */
	label: string;
	empty: ReactNode;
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
 * (a link's own behaviour); the open one is marked current.
 */
function RowList({
	reports,
	linkTo,
	label,
	projectsById,
	statuses,
	priorities,
}: {
	reports: ReportSummary[];
	linkTo: (id: number) => string;
	label: string;
	projectsById: Map<number, Project>;
	statuses: Status[] | undefined;
	priorities: Priority[] | undefined;
}) {
	const openId = useOpenReportId();
	const list = useRef<HTMLUListElement>(null);
	const [focusedId, setFocusedId] = useState<number | null>(null);
	const has = (id: number | null) => reports.some((report) => report.id === id);
	const tabStop = has(focusedId) ? focusedId : has(openId) ? openId : reports[0]?.id;
	const now = new Date();

	function move(event: KeyboardEvent<HTMLUListElement>): void {
		const links = Array.from(list.current?.querySelectorAll<HTMLAnchorElement>("a.row") ?? []);
		const index = links.indexOf(document.activeElement as HTMLAnchorElement);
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
					return (
						<li key={report.id}>
							<Link
								className={report.status === "new" ? "row is-new" : "row"}
								to={linkTo(report.id)}
								aria-current={report.id === openId ? "true" : undefined}
								tabIndex={report.id === tabStop ? 0 : -1}
								data-report={report.id}
								onFocus={() => setFocusedId(report.id)}
							>
								<span className="unread" aria-hidden="true" />
								<span className="title">{report.excerpt}</span>
								<span className="num">#{report.number}</span>
								<span className="meta">
									<StatusLabel status={report.status} statuses={statuses} />
									<PriorityLabel priority={report.priority} priorities={priorities} />
									<span className="row-project">
										{project ? <ProjectDot color={project.color} /> : null}
										{project?.name ?? messages.team.unknownProject(report.projectId)}
									</span>
									<span className="row-page">{pagePath(report.pageUrl)}</span>
									<time dateTime={report.createdAt} title={formatDateTime(report.createdAt)}>
										{formatAge(report.createdAt, now)}
									</time>
									{report.hasScreenshot ? <ScreenshotMark /> : null}
								</span>
							</Link>
						</li>
					);
				})}
			</ul>
		</>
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
