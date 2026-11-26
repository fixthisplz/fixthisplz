import { useId, useLayoutEffect, useRef, useState } from "react";
import { MAX_BULK_REPORTS } from "../shared/limits.js";
import type { Project } from "../shared/projects.js";
import type { ReportSummary } from "../shared/reports.js";
import { Checkbox } from "./Checkbox.js";
import { messages } from "./messages.js";
import { ProjectPicker } from "./ProjectPicker.js";
import { ReportActions } from "./ReportActions.js";
import { type BulkAction, useBulkReports } from "./report-queries.js";
import { selectRows } from "./selection.js";

const text = messages.reports.bulk;
export const NOTHING_CHOSEN: ReadonlySet<number> = new Set<number>();

/** How the last bulk action went: `done` once it succeeded (the choice is then empty), or its `error`. */
export interface BulkOutcome {
	done: string | null;
	error: Error | null;
}

/**
 * The rows chosen for a bulk action, for one set of filters (`query`), the row clicked last (Shift's start), and how
 * the last action on them went: any new choice drops that outcome.
 */
interface Selection extends BulkOutcome {
	query: string;
	ids: ReadonlySet<number>;
	anchor: number | null;
	/** The choice to take once the filters become its own (`carry()`): the address changes a render later. */
	carried?: Selection;
}

const nothingChosen = (query: string): Selection => ({
	query,
	ids: NOTHING_CHOSEN,
	anchor: null,
	done: null,
	error: null,
});

/**
 * The reports chosen among `choosable` (in the order shown) for the `BulkBar`, and the boxes' `toggle` (Shift for a
 * range, `selectRows()`). Other filters (`query`, or Back) drop the choice for good, so that it does not come back
 * with the filters it was made in; `carry()` keeps a choice for the filters about to apply (`query`).
 */
export function useBulkSelection(query: string, choosable: ReportSummary[]) {
	const [selection, setSelection] = useState<Selection>(() => nothingChosen(query));
	let current = selection;
	if (selection.query !== query) {
		current = selection.carried?.query === query ? selection.carried : nothingChosen(query);
		setSelection(current);
	}
	return {
		chosen: choosable.filter((report) => current.ids.has(report.id)),
		selected: current.ids,
		outcome: current as BulkOutcome,
		toggle(id: number, checked: boolean, range: boolean): void {
			const rowIds = choosable.map((report) => report.id);
			const ids = selectRows(current.ids, rowIds, id, checked, range ? current.anchor : null);
			setSelection({ ...nothingChosen(query), ids, anchor: id });
		},
		choose(ids: ReadonlySet<number>, outcome?: Partial<BulkOutcome>): void {
			setSelection({ ...nothingChosen(query), ids, ...outcome });
		},
		failed(error: Error): void {
			setSelection((last) => ({ ...last, done: null, error }));
		},
		carry(next: string, ids: ReadonlySet<number>, outcome?: Partial<BulkOutcome>): void {
			setSelection((last) => ({ ...last, carried: { ...nothingChosen(next), ids, ...outcome } }));
		},
	};
}

/**
 * The bulk actions on the rows chosen: a box choosing all those shown that can be changed, then, once some are chosen,
 * how many (or how the last action went) and `ReportActions` for them: status, priority and assignee only with a
 * project filtered (`projectId`, the project of every row), Delete always. Without one, with `onProject`, a choice of
 * one of `projects` (those whose reports the user changes) filters the list to it: `onProject` gets the project and
 * the chosen reports of it, kept chosen. One change runs at a time. After a deletion or a project choice the focus
 * goes to the count, since the control it came from goes.
 */
export function BulkBar({
	projectId,
	choosable,
	chosen,
	outcome: { done, error },
	onChoose,
	onFailed,
	onDeleted,
	projects = [],
	onProject,
}: {
	projectId: number | null;
	choosable: ReportSummary[];
	chosen: ReportSummary[];
	outcome: BulkOutcome;
	onChoose: (ids: ReadonlySet<number>, outcome?: Partial<BulkOutcome>) => void;
	onFailed: (error: Error) => void;
	onDeleted: (ids: number[]) => void;
	projects?: Project[];
	onProject?: (project: Project, kept: ReportSummary[]) => void;
}) {
	const hintId = useId();
	const bulk = useBulkReports();
	const count = useRef<HTMLParagraphElement>(null);
	const focusCount = useRef(false);
	const ids = chosen.map((report) => report.id);
	const allChosen = choosable.length > 0 && chosen.length === choosable.length;

	// After the render that closed the confirmation: the dialog has given the focus back by then.
	useLayoutEffect(() => {
		if (!focusCount.current) return;
		focusCount.current = false;
		count.current?.focus();
	});

	async function run(action: BulkAction): Promise<void> {
		const deleting = action.action === "delete";
		try {
			await bulk.mutateAsync({ ids, ...action });
		} catch (failure) {
			onFailed(failure as Error);
			throw failure;
		}
		focusCount.current = deleting;
		onChoose(NOTHING_CHOSEN, { done: deleting ? text.deleted(ids.length) : text.changed(ids.length) });
		if (deleting) onDeleted(ids);
	}

	return (
		<section className="bulk" aria-label={text.label}>
			<Checkbox
				label={text.selectAll(choosable.length)}
				checked={allChosen}
				disabled={choosable.length === 0}
				onChange={(checked) => onChoose(checked ? new Set(choosable.map((report) => report.id)) : NOTHING_CHOSEN)}
			/>
			<p className="bulk-count" role="status" ref={count} tabIndex={-1}>
				{bulk.isPending ? text.saving : (done ?? (chosen.length > 0 ? text.selected(chosen.length) : ""))}
			</p>
			{chosen.length > 0 ? (
				<ReportActions
					className="bulk-actions"
					projectId={projectId}
					count={chosen.length}
					assignLabel={text.assignee}
					disabled={chosen.length > MAX_BULK_REPORTS}
					busy={bulk.isPending}
					error={error}
					run={run}
				/>
			) : null}
			{projectId === null && onProject && chosen.length > 0 ? (
				<div className="bulk-project">
					<ProjectPicker
						label={text.projectLabel}
						projects={projects}
						excluded={[]}
						describedBy={hintId}
						onPick={(id) => {
							const project = projects.find((candidate) => candidate.id === id);
							if (!project) return;
							focusCount.current = true;
							onProject(
								project,
								chosen.filter((report) => report.projectId === id),
							);
						}}
					/>
					<p id={hintId} className="hint">
						{text.projectHint}
					</p>
				</div>
			) : null}
			{chosen.length > MAX_BULK_REPORTS ? <p className="alert">{text.tooMany}</p> : null}
		</section>
	);
}
