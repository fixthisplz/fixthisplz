import {
	type DragEvent,
	type KeyboardEvent,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { Link, useSearchParams } from "react-router";
import type { Project } from "../../shared/projects.js";
import type { Priority, ReportSummary, Status } from "../../shared/reports.js";
import { columnCount, columnFilters, nextColumn, parseBoardFilters } from "../board.js";
import { ProjectDot } from "../ColorField.js";
import { FormAlert } from "../FormAlert.js";
import { initials } from "../format.js";
import { nextRowIndex, reportProjects, trackerLabel } from "../inbox.js";
import { errorMessage, messages } from "../messages.js";
import { useProjects } from "../project-queries.js";
import { EmptyReports, ReportBrowser, useOpenReportId } from "../ReportBrowser.js";
import { AssigneeFilter, ProjectFilter } from "../ReportFilters.js";
import { type ListFilters, listSearch } from "../report-list.js";
import { useListReports, useMoveReport, usePriorities, useStatuses } from "../report-queries.js";
import { SearchField } from "../SearchField.js";
import { PriorityLabel, StatusLabel } from "../TrackerLabel.js";

const text = messages.board;
const MOVE_HINT = "board-move-hint";
const READ_HINT = "board-read-hint";

/** A card being moved: from which column, over which one, and whether by the keyboard or the pointer. */
interface Moving {
	report: ReportSummary;
	from: number;
	over: number;
	by: "keys" | "pointer";
}

/** What the columns and their cards need from the page. */
interface BoardContext {
	filters: ListFilters;
	query: string;
	statuses: Status[];
	priorities: Priority[] | undefined;
	projectsById: Map<number, Project>;
	moving: Moving | null;
	/** The card to focus when it appears in its new column. */
	refocus: RefObject<number | null>;
	setMoving: (moving: Moving | null) => void;
	cardKeyDown: (event: KeyboardEvent<HTMLAnchorElement>, report: ReportSummary, column: number) => void;
	cancelByKeys: (report: ReportSummary) => void;
	drop: (column: number) => void;
}

/**
 * Spec §9: one column per status in board order, 50 cards each then more on demand, filtered by project, assignee and
 * search (kept in the address); a card opens its report beside the board. With reports: write on its project, a card
 * moves to another column by drag and drop, or by the keyboard (Space, Left and Right, Enter, Escape), announced to
 * screen readers. The move shows at once and is undone if the hub refuses it.
 */
export function BoardPage() {
	const [search, setSearch] = useSearchParams();
	const filters = parseBoardFilters(search);
	const query = listSearch(filters);
	const setFilters = (next: ListFilters, replace = false) =>
		setSearch(new URLSearchParams(listSearch(next)), { replace });
	const statuses = useStatuses();
	const priorities = usePriorities().data;
	const projects = useProjects();
	const move = useMoveReport(filters);
	const [moving, setMoving] = useState<Moving | null>(null);
	const [said, setSaid] = useState("");
	const refocus = useRef<number | null>(null);
	const columns = (statuses.data ?? []).toSorted((a, b) => a.position - b.position);
	const nameOf = (index: number) => {
		const status = columns[index];
		return status ? trackerLabel(status, messages.statuses) : "";
	};

	function drop(index: number): void {
		const current = moving;
		setMoving(null);
		if (!current) return;
		const { report, from, by } = current;
		const target = columns[index];
		if (index === from || !target) {
			if (by === "keys") setSaid(text.cancelled(report.number, nameOf(from)));
			return;
		}
		if (by === "keys") refocus.current = report.id;
		move.mutate(
			{ report, to: target.key },
			{
				onSuccess: () => setSaid(text.moved(report.number, nameOf(index))),
				onError: () => {
					if (by === "keys") refocus.current = report.id;
					setSaid(text.failed(report.number, nameOf(from)));
				},
			},
		);
	}

	function cardKeyDown(event: KeyboardEvent<HTMLAnchorElement>, report: ReportSummary, column: number): void {
		if (moving?.by === "keys" && moving.report.id === report.id) {
			if (event.key === "Escape") {
				event.preventDefault();
				setMoving(null);
				setSaid(text.cancelled(report.number, nameOf(column)));
				return;
			}
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				drop(moving.over);
				return;
			}
			const next = nextColumn(moving.over, event.key, columns.length);
			if (next === null) return;
			event.preventDefault();
			setMoving({ ...moving, over: next });
			setSaid(text.over(nameOf(next)));
			return;
		}
		if (event.key !== " " || projects.data?.find(({ id }) => id === report.projectId)?.rights.reports !== "write")
			return;
		event.preventDefault();
		setMoving({ report, from: column, over: column, by: "keys" });
		setSaid(text.picked(report.number, nameOf(column)));
	}

	function cancelByKeys(report: ReportSummary): void {
		if (moving?.by !== "keys" || moving.report.id !== report.id) return;
		setMoving(null);
		setSaid(text.cancelled(report.number, nameOf(moving.from)));
	}

	const context: BoardContext = {
		filters,
		query,
		statuses: columns,
		priorities,
		projectsById: new Map((projects.data ?? []).map((project) => [project.id, project])),
		moving,
		refocus,
		setMoving,
		cardKeyDown,
		cancelByKeys,
		drop,
	};

	return (
		<ReportBrowser
			title={text.title}
			basePath="/board"
			search={query}
			backLabel={text.back}
			className="inbox board-view"
			actions={
				<SearchField
					label={messages.reports.search}
					placeholder={messages.reports.searchPlaceholder}
					value={filters.q}
					onChange={(q) => setFilters({ ...filters, q }, true)}
				/>
			}
			filters={
				<div className="filters">
					<ProjectFilter value={filters.project} onChange={(project) => setFilters({ ...filters, project })} />
					<AssigneeFilter
						project={filters.project}
						value={filters.assignee}
						onChange={(assignee) => setFilters({ ...filters, assignee })}
					/>
				</div>
			}
		>
			<p className="sr" id={MOVE_HINT}>
				{text.moveHint}
			</p>
			<p className="sr" id={READ_HINT}>
				{text.readHint}
			</p>
			<p className="sr" role="status" aria-live="assertive">
				{said}
			</p>
			<FormAlert error={move.error} />
			{statuses.isPending || projects.isPending ? (
				<p className="muted list-note">{messages.loading}</p>
			) : statuses.isError || projects.isError ? (
				<div className="list-note">
					<p className="alert">{errorMessage(statuses.error ?? projects.error)}</p>
					<button
						type="button"
						className="btn"
						onClick={() => {
							if (statuses.isError) void statuses.refetch();
							if (projects.isError) void projects.refetch();
						}}
					>
						{messages.retry}
					</button>
				</div>
			) : reportProjects(projects.data).length === 0 ? (
				<EmptyReports
					filtered={false}
					onClear={() => {}}
					nothing={messages.reports.nothingYet}
					noMatch={messages.reports.noMatch}
					clearFilters={messages.reports.clearFilters}
				/>
			) : (
				<div className="board">
					{columns.map((status, index) => (
						<BoardColumn key={status.key} status={status} index={index} context={context} />
					))}
				</div>
			)}
		</ReportBrowser>
	);
}

/** One status's column: its cards, newest first, 50 at a time, and where a moved card drops. */
function BoardColumn({ status, index, context }: { status: Status; index: number; context: BoardContext }) {
	const reports = useListReports(columnFilters(context.filters, status.key));
	const { moving } = context;
	const cards = reports.data ?? [];
	const isTarget = moving !== null && moving.over === index && moving.from !== index;
	const list = useRef<HTMLUListElement>(null);
	const heading = useRef<HTMLHeadingElement>(null);

	function dragOver(event: DragEvent<HTMLElement>): void {
		if (moving?.by !== "pointer") return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		if (moving.over !== index) context.setMoving({ ...moving, over: index });
	}

	// Up, Down, Home and End go through the column's cards; not while one is picked up, the arrows move it then.
	function goThrough(event: KeyboardEvent<HTMLUListElement>): void {
		if (moving?.by === "keys") return;
		const links = Array.from(list.current?.querySelectorAll<HTMLAnchorElement>("a.ticket") ?? []);
		const next = nextRowIndex(links.indexOf(document.activeElement as HTMLAnchorElement), event.key, links.length);
		if (next === null) return;
		event.preventDefault();
		links[next]?.focus();
	}

	return (
		<section
			className="col"
			aria-label={trackerLabel(status, messages.statuses)}
			data-over={isTarget ? "" : undefined}
			onDragOver={dragOver}
			onDrop={(event) => {
				if (moving?.by !== "pointer") return;
				event.preventDefault();
				context.drop(index);
			}}
		>
			<h2 ref={heading} tabIndex={-1}>
				<StatusLabel status={status.key} statuses={context.statuses} />
				<span className="n">{columnCount(cards.length, reports.hasNextPage)}</span>
				<span className="sr"> {text.cards}</span>
			</h2>
			{isTarget ? <div className="drop" aria-hidden="true" /> : null}
			{reports.isPending ? (
				<p className="muted col-note">{messages.loading}</p>
			) : reports.isError ? (
				<div className="col-note">
					<p className="alert">{errorMessage(reports.error)}</p>
					<button type="button" className="btn" onClick={() => void reports.refetch()}>
						{messages.retry}
					</button>
				</div>
			) : cards.length === 0 ? (
				isTarget ? null : (
					<p className="muted col-note">{text.emptyColumn}</p>
				)
			) : (
				<ul className="tickets" ref={list} onKeyDown={goThrough}>
					{cards.map((report) => (
						<BoardCard key={report.id} report={report} column={index} heading={heading} context={context} />
					))}
				</ul>
			)}
			{reports.hasNextPage ? (
				<button
					type="button"
					className="more"
					disabled={reports.isFetchingNextPage}
					onClick={() => void reports.fetchNextPage()}
				>
					{reports.isFetchingNextPage ? messages.reportList.loadingMore : messages.reportList.showMore}
				</button>
			) : null}
		</section>
	);
}

/**
 * A card: excerpt, number, project, priority and assignee, a link to the report; movable with reports: write. A card
 * that leaves its column while focused, other than by a keyboard move, hands the focus to the column's `heading`: a
 * card moved there falls off the column's first page once read again when newer ones fill it.
 */
function BoardCard({
	report,
	column,
	heading,
	context,
}: {
	report: ReportSummary;
	column: number;
	heading: RefObject<HTMLHeadingElement | null>;
	context: BoardContext;
}) {
	const openId = useOpenReportId();
	const card = useRef<HTMLAnchorElement>(null);
	const { moving, refocus } = context;
	const project = context.projectsById.get(report.projectId);
	const writable = project?.rights.reports === "write";
	const priority = context.priorities?.find(({ key }) => key === report.priority);

	// A card moved by the keyboard lands in another column as a new element: the focus follows it there.
	useEffect(() => {
		if (refocus.current !== report.id) return;
		refocus.current = null;
		card.current?.focus();
	}, [refocus, report.id]);

	// A layout cleanup runs while the card is still on the page, so it can tell it had the focus. A keyboard move
	// (`refocus` set) gives the focus to the card's new element itself.
	useLayoutEffect(() => {
		const element = card.current;
		return () => {
			if (element === document.activeElement && refocus.current === null) heading.current?.focus();
		};
	}, [heading, refocus]);

	return (
		<li>
			<Link
				ref={card}
				className={`ticket edge-${priority?.color ?? "grey"}`}
				to={`/board/${report.id}${context.query}`}
				aria-current={report.id === openId ? "true" : undefined}
				aria-describedby={writable ? MOVE_HINT : READ_HINT}
				data-report={report.id}
				data-moving={moving?.report.id === report.id ? "" : undefined}
				draggable={writable}
				onKeyDown={(event) => context.cardKeyDown(event, report, column)}
				onBlur={() => context.cancelByKeys(report)}
				onDragStart={(event) => {
					if (!writable) return;
					event.dataTransfer.setData("text/plain", `#${report.number}`);
					event.dataTransfer.effectAllowed = "move";
					context.setMoving({ report, from: column, over: column, by: "pointer" });
				}}
				onDragEnd={() => {
					if (context.moving?.by === "pointer") context.setMoving(null);
				}}
			>
				<span className="ticket-title">{report.excerpt}</span>
				<span className="ticket-meta">
					<span className="num">#{report.number}</span>
					<span className="row-project">
						{project ? <ProjectDot color={project.color} /> : null}
						{project?.name ?? messages.team.unknownProject(report.projectId)}
					</span>
					<PriorityLabel priority={report.priority} priorities={context.priorities} />
					{report.assignee ? (
						<span className="avatar" title={report.assignee.name}>
							<span aria-hidden="true">{initials(report.assignee.name)}</span>
							<span className="sr">{text.assignedTo(report.assignee.name)}</span>
						</span>
					) : null}
				</span>
			</Link>
		</li>
	);
}
