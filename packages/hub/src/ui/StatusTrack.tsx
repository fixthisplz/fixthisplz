import { useId } from "react";
import type { Status } from "../shared/reports.js";
import { trackerLabel } from "./inbox.js";
import { messages } from "./messages.js";
import { statusTrack, type TrackStep } from "./report.js";

const text = messages.report;

/**
 * A report's status as the mockup's track (`statusTrack()`): the flow with its passed steps, the report's own marked
 * `aria-current="step"`, then the ends apart. With `onChange` (reports: write) each step is a button that moves the
 * report there; the report's own, or every one while `busy` (a change saving), is `aria-disabled` and does nothing,
 * so the focus stays where it is. Without `onChange` the track only shows where the report is.
 */
export function StatusTrack({
	statuses,
	current,
	onChange,
	busy,
}: {
	statuses: Status[];
	current: string;
	onChange?: (status: string) => void;
	busy: boolean;
}) {
	const id = useId();
	const { flow, ends } = statusTrack(statuses, current);
	const step = (entry: TrackStep) => <Step key={entry.status.key} entry={entry} onChange={onChange} busy={busy} />;

	return (
		<div className="track-wrap">
			{onChange ? (
				<p className="sr" id={`${id}-hint`}>
					{text.trackHint}
				</p>
			) : null}
			<ol className="track" aria-label={text.track} aria-describedby={onChange ? `${id}-hint` : undefined}>
				{flow.map((entry, index) => (
					<li key={entry.status.key} className="track-step">
						{index > 0 ? <span className={`track-link ${entry.state}`} aria-hidden="true" /> : null}
						{step(entry)}
					</li>
				))}
				{ends.length > 0 ? (
					<li className="track-ends">
						<ol>
							{ends.map((entry) => (
								<li key={entry.status.key}>{step(entry)}</li>
							))}
						</ol>
					</li>
				) : null}
			</ol>
		</div>
	);
}

function Step({ entry, onChange, busy }: { entry: TrackStep; onChange?: (status: string) => void; busy: boolean }) {
	const { status, state } = entry;
	const content = (
		<>
			<span className="pip" aria-hidden="true" />
			{trackerLabel(status, messages.statuses)}
		</>
	);
	const current = state === "here" ? "step" : undefined;
	if (!onChange) {
		return (
			<span className={`track-item ${state}`} aria-current={current}>
				{content}
			</span>
		);
	}
	// Never `disabled`: the step chosen turns into the report's own, and a disabled button drops the focus to the page.
	const inert = busy || state === "here";
	return (
		<button
			type="button"
			className={`track-item ${state}`}
			aria-current={current}
			aria-disabled={inert || undefined}
			onClick={() => {
				if (!inert) onChange(status.key);
			}}
		>
			{content}
		</button>
	);
}
