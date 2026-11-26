import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Done } from "./Done.js";
import { messages } from "./messages.js";
import { usePreferences } from "./preferences.js";
import { ReportPane } from "./ReportPane.js";
import { Screen } from "./Screen.js";

/** The report the address opens (`/inbox/12`), or null. */
export function useOpenReportId(): number | null {
	const { reportId } = useParams();
	const parsed = Number(reportId);
	return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

// Says a report was deleted, from the pane or a row's menu, leaving it first when it is the open one.
const ReportDeleted = createContext<(id: number, number: number) => void>(() => {});

/** What a reports screen does once one of its reports is deleted: `(id, number)`, inside `ReportBrowser`. */
export function useReportDeleted(): (id: number, number: number) => void {
	return useContext(ReportDeleted);
}

/**
 * A screen of reports (the inbox, the list, the board): the filters and rows, beside the open report on a wide screen
 * (or the `invite` to open one; without it the rows take the whole width); on a narrow one the list, then the report
 * alone with a way back. The report closes with its ✕ button, Escape (unless a list, a menu or a dialog used it) and,
 * when the person chose it (`closeReportOnClickOutside`), a click outside it, other than on a row or card
 * (`[data-report]`, which switches to its report), a row's menu or a dialog; the focus then goes back to its row.
 * Links keep the address's filters (`search`).
 */
export function ReportBrowser({
	title,
	basePath,
	search,
	backLabel,
	filters,
	actions,
	invite,
	className = "inbox",
	children,
}: {
	title: string;
	/** `/inbox` or `/reports`: rows link to `<basePath>/<id>`. */
	basePath: string;
	/** The filters' address query, `""` or `?…`. */
	search: string;
	backLabel: string;
	filters: ReactNode;
	/** At the end of the top bar (the list's search and export). */
	actions?: ReactNode;
	/** The right-hand area's text while no report is open (the list, the inbox); without it, the board's way. */
	invite?: string;
	/** `inbox`, or `inbox board-view` for the board. */
	className?: string;
	/** The rows (`ReportRows`), or the board's columns. */
	children: ReactNode;
}) {
	const openId = useOpenReportId();
	const listSide = useRef<HTMLDivElement>(null);
	const reportSide = useRef<HTMLDivElement>(null);
	const lastOpened = useRef<number | null>(null);
	const deletedLine = useRef<HTMLDivElement>(null);
	const focusDeleted = useRef(false);
	const navigate = useNavigate();
	const closeOnClickOutside = usePreferences().closeReportOnClickOutside;
	// An object, so that saying the same text again (#2 of another project) still runs the effect below.
	const [deleted, setDeleted] = useState<{ text: string } | null>(null);

	// The report goes from the list once read again: the focus goes to the line saying it was deleted.
	function reportDeleted(id: number, number: number): void {
		focusDeleted.current = true;
		setDeleted({ text: messages.report.deleted(number) });
		if (id === openId) void navigate(`${basePath}${search}`);
	}

	// On a narrow screen the list and the report replace each other: the focus follows to the report, and back to
	// its row. On a wide one both stay in view, so the focus stays in the list for Up and Down. A report deleted from
	// the pane has no row to go back to (it leaves the list once read again): the focus goes to the line saying so.
	useEffect(() => {
		const listHidden = listSide.current?.getClientRects().length === 0;
		if (openId !== null) {
			lastOpened.current = openId;
			setDeleted(null);
			if (listHidden) reportSide.current?.focus();
			return;
		}
		if (focusDeleted.current) {
			focusDeleted.current = false;
			deletedLine.current?.focus();
			return;
		}
		const row = listSide.current?.querySelector<HTMLElement>(`[data-report="${lastOpened.current}"]`);
		if (row && document.activeElement === document.body) row.focus();
	}, [openId]);

	useEffect(() => {
		if (openId === null) return;
		const close = () => void navigate(`${basePath}${search}`);
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			if (!(event.target instanceof Element && event.target.closest("dialog"))) close();
		};
		// On click, not on pointer down: by then the press has moved the focus, which the effect above then leaves be
		// unless it fell to the page. A target gone from the page was a list's option, removed once picked. A link goes
		// where it points (another row switches the pane), which navigating here would override.
		const onClick = (event: MouseEvent) => {
			const target = event.target;
			if (!(target instanceof Element) || !target.isConnected || reportSide.current?.contains(target)) return;
			if (!target.closest("a[href], [data-report], .row-menu, dialog")) close();
		};
		document.addEventListener("keydown", onKeyDown);
		if (closeOnClickOutside) document.addEventListener("click", onClick);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			document.removeEventListener("click", onClick);
		};
	}, [openId, basePath, search, navigate, closeOnClickOutside]);

	// A report deleted from its row's menu: nothing opens or closes, so the line takes the focus here.
	useEffect(() => {
		if (deleted === null || !focusDeleted.current) return;
		focusDeleted.current = false;
		deletedLine.current?.focus();
	}, [deleted]);

	return (
		<ReportDeleted value={reportDeleted}>
			<Screen title={title} actions={actions} className="screen flush">
				<div className={className} data-open={openId === null ? undefined : ""}>
					<div className="inbox-list" ref={listSide}>
						{filters}
						<div ref={deletedLine} tabIndex={-1}>
							<Done message={deleted?.text ?? null} />
						</div>
						{children}
					</div>
					{openId === null ? (
						invite ? (
							<div className="inbox-report">
								<p className="muted choose">{invite}</p>
							</div>
						) : null
					) : (
						<div className="inbox-report" ref={reportSide} tabIndex={-1}>
							<p className="back inbox-back">
								<Link to={`${basePath}${search}`}>← {backLabel}</Link>
							</p>
							<ReportPane
								key={openId}
								reportId={openId}
								onDeleted={(number) => reportDeleted(openId, number)}
								onClose={() => void navigate(`${basePath}${search}`)}
							/>
						</div>
					)}
				</div>
			</Screen>
		</ReportDeleted>
	);
}
