import { type FormEvent, useId, useState } from "react";
import type { ReporterReport } from "../../../shared/privacy.js";
import { Checkbox } from "../../Checkbox.js";
import { Done } from "../../Done.js";
import { FormAlert } from "../../FormAlert.js";
import { formatDateTime } from "../../format.js";
import { trackerLabel } from "../../inbox.js";
import { messages } from "../../messages.js";
import { useReporterExport, useReporterSearch } from "../../privacy-queries.js";
import { Section } from "../../Section.js";
import { EraseDialog } from "./EraseDialog.js";

const text = messages.privacySettings;

/**
 * Settings → Privacy's reporter requests (spec §11.3): an address, then the reports it left (all chosen) and those
 * mentioning it (ticked one by one), exported as a ZIP or erased. The address stays in this component's state and
 * the requests' bodies.
 */
export function ReporterRequests() {
	const inputId = useId();
	const search = useReporterSearch();
	const exporting = useReporterExport();
	// The address the results are for: typing another one does not change what Export and Erase act on.
	const [email, setEmail] = useState("");
	const [ticked, setTicked] = useState<number[]>([]);
	const [includeNotes, setIncludeNotes] = useState(false);
	const [erasing, setErasing] = useState(false);
	const [erased, setErased] = useState<number | null>(null);
	const found = search.data;
	const chosen = [...(found?.reports.map(({ id }) => id) ?? []), ...ticked];

	function find(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const typed = String(new FormData(event.currentTarget).get("email"));
		setEmail(typed);
		setTicked([]);
		setErased(null);
		exporting.reset();
		search.mutate(typed);
	}

	return (
		<Section title={text.reporterTitle}>
			<p className="hint">{text.reporterIntro}</p>
			<form className="reporter-find" onSubmit={find}>
				<label className="reporter-find-label" htmlFor={inputId}>
					{text.reporterEmail}
				</label>
				<input
					className="reporter-find-input"
					id={inputId}
					name="email"
					type="email"
					autoComplete="off"
					required
					maxLength={254}
				/>
				<button className="btn" type="submit" disabled={search.isPending}>
					{search.isPending ? text.finding : text.find}
				</button>
			</form>
			<FormAlert error={search.error} />
			<Done message={erased === null ? null : text.erased(erased)} />
			{found ? (
				<>
					<FoundTable title={text.ownTitle(found.reports.length)} reports={found.reports} />
					{found.reports.length === 0 ? <p className="muted">{text.noOwn}</p> : null}
					{found.mentioned.length > 0 ? (
						<>
							<FoundTable
								title={text.mentionedTitle(found.mentioned.length)}
								reports={found.mentioned}
								ticked={ticked}
								onTick={(id, on) => setTicked(on ? [...ticked, id] : ticked.filter((other) => other !== id))}
							/>
							<p className="hint">{text.mentionedHint}</p>
						</>
					) : null}
					{found.reports.length + found.mentioned.length === 0 ? null : (
						<div className="reporter-actions">
							<p className="muted reporter-chosen">{text.chosen(chosen.length)}</p>
							<Checkbox
								label={text.includeNotes}
								hint={text.includeNotesHint}
								checked={includeNotes}
								onChange={setIncludeNotes}
							/>
							<FormAlert error={exporting.error} />
							<div className="actions">
								<button
									type="button"
									className="btn"
									disabled={chosen.length === 0 || exporting.isPending}
									onClick={() => exporting.mutate({ email, reportIds: chosen, includeNotes })}
								>
									{exporting.isPending ? text.exporting : text.export}
								</button>
								<button
									type="button"
									className="btn danger"
									disabled={chosen.length === 0}
									onClick={() => setErasing(true)}
								>
									{text.erase}
								</button>
							</div>
						</div>
					)}
				</>
			) : null}
			{erasing ? (
				<EraseDialog
					email={email}
					reportIds={chosen}
					onClose={() => setErasing(false)}
					onErased={(count) => {
						setErasing(false);
						setErased(count);
						search.reset();
					}}
				/>
			) : null}
		</Section>
	);
}

/** The reports found, a row each (stacked on a phone); with `onTick`, a checkbox per row to include it. */
function FoundTable({
	title,
	reports,
	ticked,
	onTick,
}: {
	title: string;
	reports: ReporterReport[];
	ticked?: number[];
	onTick?: (id: number, on: boolean) => void;
}) {
	const headingId = useId();
	return (
		<>
			<h4 id={headingId}>{title}</h4>
			{reports.length > 0 ? (
				<div className="table-wrap">
					<table className="team reporter-reports" aria-labelledby={headingId}>
						<thead>
							<tr>
								<th scope="col">{text.report}</th>
								<th scope="col">{text.received}</th>
								<th scope="col">{text.status}</th>
								<th scope="col">{text.screenshot}</th>
							</tr>
						</thead>
						<tbody>
							{reports.map((report) => {
								const name = `#${report.number} · ${report.projectName}`;
								return (
									<tr key={report.id}>
										<td>
											{onTick ? (
												<Checkbox
													label={name}
													name={text.include(report.number)}
													checked={ticked?.includes(report.id) ?? false}
													onChange={(on) => onTick(report.id, on)}
												/>
											) : (
												name
											)}
											{report.anonymised ? <span className="hint found-note">{text.anonymised}</span> : null}
										</td>
										<td data-label={text.received}>
											<time dateTime={report.createdAt}>{formatDateTime(report.createdAt)}</time>
										</td>
										<td data-label={text.status}>{trackerLabel(report.status, messages.statuses)}</td>
										<td data-label={text.screenshot}>{report.hasScreenshot ? text.yes : text.no}</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			) : null}
		</>
	);
}
