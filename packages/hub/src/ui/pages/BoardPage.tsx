import { type DragEvent, Fragment, type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { Project } from "../../shared/projects.js";
import type { Priority, ReportSummary, Status } from "../../shared/reports.js";
import { BulkBar, useBulkSelection } from "../BulkBar.js";
import { columnCount, columnFilters, nextColumn, positionAfter } from "../board.js";
import { DateRange } from "../DateRange.js";
import { FormAlert } from "../FormAlert.js";
import { useFocusHandoff } from "../focus-handoff.js";
import { initials } from "../format.js";
import { nextRowIndex, reportProjects, trackerLabel } from "../inbox.js";
import { errorMessage, messages } from "../messages.js";
import { ProjectPicker } from "../ProjectPicker.js";
import { useProjects } from "../project-queries.js";
import { ReportBrowser, useOpenReportId } from "../ReportBrowser.js";
import { AssigneeFilter, PriorityFilter, ProjectFilter } from "../ReportFilters.js";
import { ReportMenu } from "../ReportMenu.js";
import { EmptyReports, type RowSelection } from "../ReportRows.js";
import { type ListFilters, listSearch, parseListFilters, withProject } from "../report-list.js";
import { useListReports, useMoveReport, usePriorities, useReorderReport, useStatuses } from "../report-queries.js";
import { SearchField } from "../SearchField.js";
import { PriorityLabel, StatusLabel } from "../TrackerLabel.js";
import { valuesOf, valueToken } from "../tracker-values.js";
import { ViewSwitch } from "../ViewSwitch.js";

const text = messages.board;
const MOVE_HINT = "board-move-hint";
const READ_HINT = "board-read-hint";
const NO_CARDS: ReportSummary[] = [];

/**
 * A card being moved: from which column, over which one, whether by the keyboard or the pointer, and where in the
 * column it is over it would go: `point`, before the card at that index (the column's length for the end), null for
 * nowhere yet (in its own column, where it is).
 */
interface Moving {
	report: ReportSummary;
	from: number;
	over: number;
	by: "keys" | "pointer";
	point: number | null;
}

/** What the columns and their cards need from the page. */
interface BoardContext {
	filters: ListFilters;
	query: string;
	statuses: Status[];
	priorities: Priority[];
	project: Project;
	moving: Moving | null;
	selection: RowSelection | undefined;
	/** The card to focus once it shows in its new column or place. */
	refocus: RefObject<number | null>;
	setMoving: (moving: Moving | null) => void;
	cardKeyDown: (event: KeyboardEvent<HTMLAnchorElement>, report: ReportSummary, column: number, ids: number[]) => void;
	cancelByKeys: (report: ReportSummary) => void;
	drop: (column: number) => void;
	/** Says where a card went once its ⋮ menu changed its status. */
	statusChanged: (report: ReportSummary, status: string) => void;
	/** A column's cards as shown, for the selection. */
	shown: (status: Status, cards: ReportSummary[]) => void;
}

// A card's final index in its column once dropped at `point`, from its own `index` there.
const placeOf = (point: number, index: number) => (point > index ? point - 1 : point);

/**
 * Spec §9: the list's reports as columns, for exactly one project (without one, it asks to pick it): one column per
 * status of that project in board order, 50 cards each then more on demand. The list's filters but the statuses apply,
 * shared with the list in the address; the same selection, bulk bar and ⋮ menu. With reports: write, a card moves to
 * a chosen place in another column or in its own, by drag and drop or by the keyboard (Space, the arrows, Enter,
 * Escape), announced to screen readers. A move shows at once and is undone if the hub refuses it.
 */
export function BoardPage() {
	const [search, setSearch] = useSearchParams();
	const navigate = useNavigate();
	const openId = useOpenReportId();
	const filters = parseListFilters(search);
	const query = listSearch(filters);
	const setFilters = (next: ListFilters, replace = false) =>
		setSearch(new URLSearchParams(listSearch(next)), { replace });
	const statuses = useStatuses();
	const priorities = usePriorities().data;
	const projects = useProjects();
	const readable = reportProjects(projects.data ?? []);
	const project = readable.find(({ id }) => id === filters.project);
	const writable = project?.rights.reports === "write";
	const move = useMoveReport(filters);
	const reorder = useReorderReport(filters);
	const [moving, setMoving] = useState<Moving | null>(null);
	const [said, setSaid] = useState("");
	const [failure, setFailure] = useState<Error | null>(null);
	const refocus = useRef<number | null>(null);
	const columns = project ? valuesOf(statuses.data, project.id).toSorted((a, b) => a.position - b.position) : [];
	const nameOf = (index: number) => {
		const status = columns[index];
		return status ? trackerLabel(status, messages.statuses) : "";
	};

	// Each column's cards as shown, by `{projectId}:{key}`, so that another project's column never counts.
	const [shownCards, setShownCards] = useState<ReadonlyMap<string, ReportSummary[]>>(new Map());
	const choosable = writable ? columns.flatMap((status) => shownCards.get(valueToken(status)) ?? []) : NO_CARDS;
	const selection = useBulkSelection(query, choosable);
	const idsOf = (index: number) => {
		const status = columns[index];
		return (status ? (shownCards.get(valueToken(status)) ?? NO_CARDS) : NO_CARDS).map(({ id }) => id);
	};

	function drop(index: number): void {
		const current = moving;
		setMoving(null);
		if (!current) return;
		const { report, from, by, point } = current;
		const ids = idsOf(index);
		if (index === from) {
			const after = point === null ? undefined : positionAfter(ids, report.id, point);
			if (after === undefined || point === null) {
				if (by === "keys") setSaid(text.cancelled(report.number, nameOf(from)));
				return;
			}
			const place = placeOf(point, ids.indexOf(report.id)) + 1;
			if (by === "keys") refocus.current = report.id;
			answered(current, reorder.mutateAsync({ report, after }), text.reordered(report.number, place, nameOf(from)));
			return;
		}
		const target = columns[index];
		if (!target) return;
		const at = Math.min(point ?? 0, ids.length);
		if (by === "keys") refocus.current = report.id;
		answered(
			current,
			move.mutateAsync({ report, to: target.key, after: positionAfter(ids, report.id, at) ?? null }),
			text.movedAt(report.number, nameOf(index), at + 1),
		);
	}

	/**
	 * Says how a drop ended. Its own promise, not `mutate()`'s callbacks nor the mutation's error: both follow only the
	 * latest drop, so a refusal answered after another drop started would go unsaid.
	 */
	function answered({ report, by, from }: Moving, saved: Promise<unknown>, done: string): void {
		setFailure(null);
		saved.then(
			() => setSaid(done),
			(error: Error) => {
				if (by === "keys") refocus.current = report.id;
				setSaid(text.failed(report.number, nameOf(from)));
				setFailure(error);
			},
		);
	}

	function cardKeyDown(
		event: KeyboardEvent<HTMLAnchorElement>,
		report: ReportSummary,
		column: number,
		ids: number[],
	): void {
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
			if (event.key === "ArrowUp" || event.key === "ArrowDown") {
				event.preventDefault();
				if (moving.point === null) return;
				const by = event.key === "ArrowUp" ? -1 : 1;
				if (moving.over !== moving.from) {
					// Another column: any place from its top to its end.
					const count = idsOf(moving.over).length;
					const point = Math.min(Math.max(moving.point + by, 0), count);
					setMoving({ ...moving, point });
					setSaid(text.placed(point + 1, count + 1));
					return;
				}
				const index = ids.indexOf(report.id);
				const place = Math.min(Math.max(placeOf(moving.point, index) + by, 0), ids.length - 1);
				setMoving({ ...moving, point: place > index ? place + 1 : place });
				setSaid(text.placed(place + 1, ids.length));
				return;
			}
			const next = nextColumn(moving.over, event.key, columns.length);
			if (next === null) return;
			event.preventDefault();
			// Already over that column (an edge, or Home/End there): the chosen place stays.
			if (next === moving.over) return;
			if (next === moving.from) {
				const index = ids.indexOf(report.id);
				setMoving({ ...moving, over: next, point: index });
				setSaid(text.overAt(nameOf(next), index + 1, ids.length));
				return;
			}
			setMoving({ ...moving, over: next, point: 0 });
			setSaid(text.overAt(nameOf(next), 1, idsOf(next).length + 1));
			return;
		}
		if (event.key !== " " || !writable) return;
		event.preventDefault();
		setMoving({ report, from: column, over: column, by: "keys", point: ids.indexOf(report.id) });
		setSaid(text.picked(report.number, nameOf(column)));
	}

	function cancelByKeys(report: ReportSummary): void {
		if (moving?.by !== "keys" || moving.report.id !== report.id) return;
		setMoving(null);
		setSaid(text.cancelled(report.number, nameOf(moving.from)));
	}

	function statusChanged(report: ReportSummary, key: string): void {
		const index = columns.findIndex((status) => status.key === key);
		setSaid(text.moved(report.number, nameOf(index)));
	}

	function shown(status: Status, cards: ReportSummary[]): void {
		const token = valueToken(status);
		setShownCards((last) => (last.get(token) === cards ? last : new Map(last).set(token, cards)));
	}

	const board = project ? (
		<div className="board">
			{columns.map((status, index) => (
				<BoardColumn
					key={valueToken(status)}
					status={status}
					index={index}
					context={{
						filters,
						query,
						statuses: columns,
						priorities: valuesOf(priorities, project.id),
						project,
						moving,
						selection: writable
							? { isSelectable: () => true, selected: selection.selected, onToggle: selection.toggle }
							: undefined,
						refocus,
						setMoving,
						cardKeyDown,
						cancelByKeys,
						drop,
						statusChanged,
						shown,
					}}
				/>
			))}
		</div>
	) : (
		<div className="list-note board-prompt">
			<p>{text.pickProject}</p>
			<ProjectPicker
				label={text.projectLabel}
				projects={readable}
				excluded={[]}
				onPick={(id) => setFilters(withProject(filters, id))}
			/>
		</div>
	);

	return (
		<ReportBrowser
			title={text.title}
			basePath="/board"
			search={query}
			backLabel={text.back}
			className="inbox board-view"
			actions={
				<>
					<ViewSwitch current="board" search={query} />
					<SearchField
						label={messages.reports.search}
						placeholder={messages.reports.searchPlaceholder}
						value={filters.q}
						onChange={(q) => setFilters({ ...filters, q }, true)}
					/>
				</>
			}
			filters={
				<div className="list-head">
					<div className="filters">
						<ProjectFilter value={filters.project} onChange={(id) => setFilters(withProject(filters, id))} />
						<PriorityFilter filters={filters} onChange={(priority) => setFilters({ ...filters, priority })} />
						<AssigneeFilter
							project={filters.project}
							value={filters.assignee}
							onChange={(assignee) => setFilters({ ...filters, assignee })}
						/>
						<DateRange
							label={messages.reports.received}
							fromLabel={messages.reports.from}
							toLabel={messages.reports.to}
							from={filters.from}
							to={filters.to}
							onChange={(range) => setFilters({ ...filters, ...range })}
						/>
					</div>
					{project && writable ? (
						<BulkBar
							projectId={project.id}
							choosable={choosable}
							chosen={selection.chosen}
							outcome={selection.outcome}
							onChoose={selection.choose}
							onFailed={selection.failed}
							onDeleted={(ids) => {
								if (openId !== null && ids.includes(openId)) navigate(`/board${query}`);
							}}
						/>
					) : null}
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
			<FormAlert error={failure} />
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
			) : readable.length === 0 ? (
				<EmptyReports
					filtered={false}
					onClear={() => {}}
					nothing={messages.reports.nothingYet}
					noMatch={messages.reports.noMatch}
					clearFilters={messages.reports.clearFilters}
				/>
			) : (
				board
			)}
		</ReportBrowser>
	);
}

/**
 * One status's column: its cards in board order, 50 at a time, and the line where a card moved over it would go (one
 * of its own only when that is another place).
 */
function BoardColumn({ status, index, context }: { status: Status; index: number; context: BoardContext }) {
	const reports = useListReports(columnFilters(context.filters, status.key));
	const { moving, shown } = context;
	const cards = reports.data ?? NO_CARDS;
	const ids = cards.map((report) => report.id);
	const isTarget = moving !== null && moving.over === index && moving.from !== index;
	const line =
		moving !== null &&
		moving.over === index &&
		moving.point !== null &&
		positionAfter(ids, moving.report.id, moving.point) !== undefined
			? Math.min(moving.point, cards.length)
			: null;
	const list = useRef<HTMLUListElement>(null);
	const heading = useRef<HTMLHeadingElement>(null);

	useEffect(() => shown(status, cards), [shown, status, cards]);

	// Over the column but not a card: in its own column, where it was, until over a card; in another one, the end
	// below its last card, else the place already shown there, else the top.
	function dragOver(event: DragEvent<HTMLElement>): void {
		if (moving?.by !== "pointer") return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		if (moving.from === index) {
			if (moving.over !== index) context.setMoving({ ...moving, over: index, point: null });
			return;
		}
		const bottom = list.current?.getBoundingClientRect().bottom;
		const kept = moving.over === index ? moving.point : null;
		const point = bottom !== undefined && event.clientY > bottom ? cards.length : (kept ?? 0);
		if (moving.over !== index || moving.point !== point) context.setMoving({ ...moving, over: index, point });
	}

	// Over a card: it would go before it, or after it below its middle.
	function dragOverCard(event: DragEvent<HTMLElement>, place: number): void {
		if (moving?.by !== "pointer") return;
		event.preventDefault();
		event.stopPropagation();
		event.dataTransfer.dropEffect = "move";
		const box = event.currentTarget.getBoundingClientRect();
		const point = event.clientY > box.top + box.height / 2 ? place + 1 : place;
		if (moving.over !== index || moving.point !== point) context.setMoving({ ...moving, over: index, point });
	}

	// Up, Down, Home and End on a card go through the column's cards; not while one is picked up, the arrows move it
	// then. Keys pressed in a card's ⋮ menu are its controls'.
	function goThrough(event: KeyboardEvent<HTMLUListElement>): void {
		if (moving?.by === "keys" || !(event.target instanceof HTMLAnchorElement)) return;
		const links = Array.from(list.current?.querySelectorAll<HTMLAnchorElement>("a.ticket") ?? []);
		const next = nextRowIndex(links.indexOf(event.target), event.key, links.length);
		if (next === null) return;
		event.preventDefault();
		links[next]?.focus();
	}

	const dropLine = <li className="drop-line" aria-hidden="true" />;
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
				line === null ? (
					<p className="muted col-note">{text.emptyColumn}</p>
				) : (
					<ul className="tickets">{dropLine}</ul>
				)
			) : (
				<ul className="tickets" ref={list} onKeyDown={goThrough}>
					{cards.map((report, place) => (
						<Fragment key={report.id}>
							{line === place ? dropLine : null}
							<BoardCard
								report={report}
								column={index}
								place={place}
								ids={ids}
								heading={heading}
								context={context}
								onDragOver={(event) => dragOverCard(event, place)}
							/>
						</Fragment>
					))}
					{line === cards.length ? dropLine : null}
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
 * A card: its number before its excerpt, its priority and assignee, a link to the report; with reports: write, a box
 * for the bulk bar before the link and a ⋮ menu after it (never inside it), and the card moves. A card that leaves its
 * column while focused, other than by a keyboard move, hands the focus to the column's `heading`: a card moved there
 * falls off the column's first page once read again when newer ones fill it.
 */
function BoardCard({
	report,
	column,
	place,
	ids,
	heading,
	context,
	onDragOver,
}: {
	report: ReportSummary;
	column: number;
	/** Its index in the column. */
	place: number;
	ids: number[];
	heading: RefObject<HTMLHeadingElement | null>;
	context: BoardContext;
	onDragOver: (event: DragEvent<HTMLElement>) => void;
}) {
	const openId = useOpenReportId();
	const item = useRef<HTMLLIElement>(null);
	const card = useRef<HTMLAnchorElement>(null);
	const { moving, refocus, selection } = context;
	const writable = context.project.rights.reports === "write";
	const priority = context.priorities.find(({ key }) => key === report.priority);

	// A card moved by the keyboard lands in another column as a new element, or in another place, which the browser
	// may blur: the focus follows it there.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `place`, so that it runs again once the card moved in its column.
	useEffect(() => {
		if (refocus.current !== report.id) return;
		refocus.current = null;
		card.current?.focus();
	}, [refocus, report.id, place]);

	// A keyboard move (`refocus` set) gives the focus to the card's new element itself.
	useFocusHandoff(item, () => (refocus.current === null ? heading.current : null));

	return (
		<li className="ticket-item" ref={item}>
			{selection ? (
				<span className="ticket-check">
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
				</span>
			) : null}
			<Link
				ref={card}
				className={`ticket edge-${priority?.color ?? "grey"}`}
				to={`/board/${report.id}${context.query}`}
				aria-current={report.id === openId ? "true" : undefined}
				aria-describedby={writable ? MOVE_HINT : READ_HINT}
				data-report={report.id}
				data-moving={moving?.report.id === report.id ? "" : undefined}
				draggable={writable}
				onKeyDown={(event) => context.cardKeyDown(event, report, column, ids)}
				onBlur={() => context.cancelByKeys(report)}
				onDragOver={onDragOver}
				onDragStart={(event) => {
					if (!writable) return;
					event.dataTransfer.setData("text/plain", `#${report.number}`);
					event.dataTransfer.effectAllowed = "move";
					context.setMoving({ report, from: column, over: column, by: "pointer", point: null });
				}}
				onDragEnd={() => {
					if (context.moving?.by === "pointer") context.setMoving(null);
				}}
			>
				<span className="ticket-head">
					<span className="num">#{report.number}</span> <span>{report.excerpt}</span>
				</span>
				<span className="ticket-meta">
					<PriorityLabel priority={report.priority} priorities={context.priorities} />
					{report.assignee ? (
						<span className="avatar" title={report.assignee.name}>
							<span aria-hidden="true">{initials(report.assignee.name)}</span>
							<span className="sr">{text.assignedTo(report.assignee.name)}</span>
						</span>
					) : null}
				</span>
			</Link>
			{writable ? (
				<ReportMenu
					report={report}
					onChanged={(action) => {
						if (action.action === "status") context.statusChanged(report, action.value);
					}}
				/>
			) : null}
		</li>
	);
}
