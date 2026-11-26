import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import type { ReportSummary } from "../shared/reports.js";
import { messages } from "./messages.js";
import { ReportActions } from "./ReportActions.js";
import { useReportDeleted } from "./ReportBrowser.js";
import { type BulkAction, type ReportWrite, useDeleteReport, useReportWrite } from "./report-queries.js";

const text = messages.reports.menu;

/** A bulk action as the write it makes on one report. */
function writeOf(action: Exclude<BulkAction, { action: "delete" }>): ReportWrite {
	switch (action.action) {
		case "status":
			return { status: action.value };
		case "priority":
			return { priority: action.value };
		case "assignee":
			return { assigneeId: action.value };
	}
}

/**
 * A row's or card's ⋮ button (reports: write) opening a small popover with the bulk bar's `ReportActions` for this one
 * report: a change `PATCH`es it, then the popover closes and `onChanged` gets it; Delete asks first, then says so
 * (`useReportDeleted()`).
 * Escape (unless a list or dialog inside used it) closes it with the focus back on ⋮, a press outside closes it.
 */
export function ReportMenu({
	report,
	onChanged,
}: {
	report: ReportSummary;
	/** After a change other than Delete has been made. */
	onChanged?: (action: Exclude<BulkAction, { action: "delete" }>) => void;
}) {
	const id = useId();
	const [open, setOpen] = useState(false);
	const wrapper = useRef<HTMLDivElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const write = useReportWrite(report.id);
	const remove = useDeleteReport(report.id);
	const reportDeleted = useReportDeleted();

	useEffect(() => {
		if (!open) return;
		const outside = (event: PointerEvent) => {
			if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", outside);
		return () => document.removeEventListener("pointerdown", outside);
	}, [open]);

	function close(): void {
		setOpen(false);
		button.current?.focus();
	}

	function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
		if (event.key !== "Escape" || event.defaultPrevented) return;
		event.preventDefault();
		close();
	}

	async function run(action: BulkAction): Promise<void> {
		if (action.action === "delete") {
			await remove.mutateAsync();
			reportDeleted(report.id, report.number);
			return;
		}
		await write.mutateAsync(writeOf(action));
		close();
		onChanged?.(action);
	}

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: Escape from any control inside closes the popover.
		<div className="row-menu" ref={wrapper} onKeyDown={onKeyDown}>
			<button
				ref={button}
				type="button"
				className="btn icon"
				aria-label={text.open(report.number)}
				aria-expanded={open}
				aria-controls={open ? `${id}-menu` : undefined}
				onClick={() => setOpen(!open)}
			>
				<span aria-hidden="true">⋮</span>
			</button>
			{open ? (
				<fieldset id={`${id}-menu`} aria-label={text.label(report.number)} className="menu-popover">
					<ReportActions
						className="menu-actions"
						projectId={report.projectId}
						count={1}
						assignLabel={text.assign(report.number)}
						busy={write.isPending || remove.isPending}
						error={write.error ?? remove.error}
						run={run}
					/>
				</fieldset>
			) : null}
		</div>
	);
}
