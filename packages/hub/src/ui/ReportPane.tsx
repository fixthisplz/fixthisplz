import type { ReportContext } from "@fixthisplz/schema";
import { type FormEvent, useEffect, useId, useState } from "react";
import { MAX_NOTE_LENGTH } from "../shared/limits.js";
import type { Assignee, Priority, ReportDetail, Status } from "../shared/reports.js";
import { ProjectDot } from "./ColorField.js";
import { CancelButton, Dialog } from "./Dialog.js";
import { Done } from "./Done.js";
import { FormAlert } from "./FormAlert.js";
import { formatAge, formatDateTime } from "./format.js";
import { errorMessage, messages } from "./messages.js";
import { useProjects } from "./project-queries.js";
import { BrowserLog, ReportFacts } from "./ReportFacts.js";
import { ReportScreenshot } from "./ReportScreenshot.js";
import { activityText } from "./report.js";
import {
	type ReportWrite,
	useAddNote,
	useAssignees,
	useDeleteReport,
	usePriorities,
	useReport,
	useReportActivity,
	useReportWrite,
	useStatuses,
} from "./report-queries.js";
import { Select } from "./Select.js";
import { StatusTrack } from "./StatusTrack.js";
import { priorityOptions } from "./TrackerLabel.js";

const text = messages.report;

/**
 * The report open in the inbox (spec §9), beside the list on a wide screen, as its own view on a narrow one: the
 * description and reporter, the status track, the screenshot, where it happened, what the browser saw, the raw
 * context, the priority, the assignee, the history with the team's notes, and deletion. Opening a `new` report marks it
 * seen with an explicit, idempotent POST, so reading or prefetching the report never changes it. Every change needs
 * reports: write; without it the pane is read-only. `onDeleted` gets the report's number once it is deleted.
 */
export function ReportPane({ reportId, onDeleted }: { reportId: number; onDeleted: (number: number) => void }) {
	const report = useReport(reportId);
	const seen = useReportWrite(reportId);
	const { mutate: markSeen, isIdle: notMarkedYet } = seen;
	const status = report.data?.status;

	useEffect(() => {
		if (status === "new" && notMarkedYet) markSeen({ seen: true });
	}, [status, notMarkedYet, markSeen]);

	if (report.isPending) return <p className="muted">{messages.loading}</p>;
	if (report.isError) {
		return (
			<div className="list-note">
				<p className="alert">{errorMessage(report.error)}</p>
				<button type="button" className="btn" onClick={() => void report.refetch()}>
					{messages.retry}
				</button>
			</div>
		);
	}
	return <ReportView report={report.data} seenError={seen.error} onDeleted={onDeleted} />;
}

function ReportView({
	report,
	seenError,
	onDeleted,
}: {
	report: ReportDetail;
	seenError: Error | null;
	onDeleted: (number: number) => void;
}) {
	const headingId = useId();
	const project = useProjects().data?.find(({ id }) => id === report.projectId);
	const statuses = useStatuses().data;
	const priorities = usePriorities().data;
	const assignees = useAssignees([report.projectId])?.[0];
	const change = useReportWrite(report.id);
	const [deleting, setDeleting] = useState(false);
	const canWrite = project?.rights.reports === "write";
	// Saving one change at a time: a field keeps the focus while it saves, so further picks are ignored, not queued.
	const write = (values: ReportWrite) => {
		if (!change.isPending) change.mutate(values);
	};
	// The hub checked the context against report.schema.json when it received the report.
	const context = report.context as unknown as ReportContext;

	return (
		<article className="report-pane" aria-labelledby={headingId}>
			<header>
				<p className="byline">
					{project ? <ProjectDot color={project.color} /> : null}
					{project?.name ?? messages.team.unknownProject(report.projectId)}
				</p>
				<h2 id={headingId}>{text.title(report.number)}</h2>
			</header>
			<p className="quote">{report.description}</p>
			<p className="byline">
				{report.reporterEmail
					? text.from(report.reporterEmail)
					: report.reporterEmailUnreadable
						? text.emailUnreadable
						: text.anonymous}{" "}
				·{" "}
				<time dateTime={report.createdAt} title={formatDateTime(report.createdAt)}>
					{formatAge(report.createdAt)}
				</time>
			</p>

			<FormAlert error={change.error ?? seenError} />
			{statuses ? (
				<StatusTrack
					statuses={statuses}
					current={report.status}
					busy={change.isPending}
					onChange={canWrite ? (status) => change.mutate({ status }) : undefined}
				/>
			) : null}

			{report.hasScreenshot ? (
				<ReportScreenshot reportId={report.id} number={report.number} capture={context.capture} />
			) : null}

			<ReportFacts context={context} pageUrl={report.pageUrl} />

			<div className="report-cols">
				<div>
					<BrowserLog context={context} />
					<History reportId={report.id} statuses={statuses} priorities={priorities} assignees={assignees} />
					{canWrite ? <NoteComposer reportId={report.id} /> : null}
				</div>
				<aside className="report-side" aria-label={text.properties}>
					<dl>
						<div className="field">
							<dt>{text.priority}</dt>
							<dd>
								<Select
									label={text.priority}
									hideLabel
									value={report.priority}
									options={priorityOptions(priorities ?? [])}
									// Not disabled while saving: the field has the focus, which a disabled one drops to the page.
									disabled={!canWrite || !priorities}
									onChange={(priority) => write({ priority })}
								/>
							</dd>
						</div>
						<div className="field">
							<dt>{text.assignee}</dt>
							<dd>
								<Select
									label={text.assignee}
									hideLabel
									value={report.assigneeId ?? ""}
									options={assigneeOptions(assignees ?? [], report.assigneeId)}
									disabled={!canWrite || !assignees}
									onChange={(id) => write({ assigneeId: id === "" ? null : id })}
								/>
							</dd>
						</div>
						<div className="field">
							<dt>{text.received}</dt>
							<dd>{formatDateTime(report.createdAt)}</dd>
						</div>
					</dl>
					<p className="muted" role="status">
						{change.isPending ? text.saving : ""}
					</p>
					{canWrite ? (
						<button type="button" className="btn danger" onClick={() => setDeleting(true)}>
							{text.delete}
						</button>
					) : null}
				</aside>
			</div>
			{deleting ? <DeleteDialog report={report} onClose={() => setDeleting(false)} onDeleted={onDeleted} /> : null}
		</article>
	);
}

/** The assignee choices: nobody, then whoever writes the project's reports; a current assignee no longer among them stays shown. */
function assigneeOptions(assignees: Assignee[], current: string | null) {
	const options = [{ value: "", label: text.nobody }, ...assignees.map(({ id, name }) => ({ value: id, label: name }))];
	if (current !== null && !assignees.some(({ id }) => id === current))
		options.push({ value: current, label: text.noAccess });
	return options;
}

function History({
	reportId,
	statuses,
	priorities,
	assignees,
}: {
	reportId: number;
	statuses: Status[] | undefined;
	priorities: Priority[] | undefined;
	assignees: Assignee[] | undefined;
}) {
	const activity = useReportActivity(reportId);
	const now = new Date();
	return (
		<section className="report-section" aria-labelledby="report-history">
			<h3 id="report-history">{text.history}</h3>
			{activity.isPending ? <p className="muted">{messages.loading}</p> : null}
			{activity.isError ? <p className="alert">{errorMessage(activity.error)}</p> : null}
			{activity.data ? (
				<ol className="timeline" aria-labelledby="report-history">
					{activity.data.map((entry) => {
						const { author, text: line } = activityText(entry, statuses, priorities, assignees);
						const when = (
							<time className="when" dateTime={entry.at} title={formatDateTime(entry.at)}>
								{formatAge(entry.at, now)}
							</time>
						);
						if (entry.kind === "note") {
							return (
								<li key={entry.id} className="event note">
									{when}
									<span>
										{author} · {text.noteLabel}
									</span>
									<p className="note-body">{line}</p>
								</li>
							);
						}
						return (
							<li key={entry.id} className="event">
								{when}
								<span>{author ? `${author} · ${line}` : line}</span>
							</li>
						);
					})}
				</ol>
			) : null}
		</section>
	);
}

/** The mockup's composer under the history: an internal note for the team, never sent to the reporter. */
function NoteComposer({ reportId }: { reportId: number }) {
	const id = useId();
	const [body, setBody] = useState("");
	const [added, setAdded] = useState(false);
	const add = useAddNote(reportId);

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		setAdded(false);
		add.mutate(body.trim(), {
			onSuccess: () => {
				setBody("");
				setAdded(true);
			},
		});
	}

	return (
		<form className="composer" onSubmit={submit}>
			<FormAlert error={add.error} />
			<label className="sr" htmlFor={id}>
				{text.addNote}
			</label>
			<textarea
				id={id}
				value={body}
				maxLength={MAX_NOTE_LENGTH}
				placeholder={text.addNotePlaceholder}
				aria-describedby={`${id}-hint`}
				onChange={(event) => setBody(event.currentTarget.value)}
			/>
			<p id={`${id}-hint`} className="hint">
				{text.noteHint}
			</p>
			<div className="actions">
				<button type="submit" className="btn" disabled={add.isPending || body.trim() === ""}>
					{add.isPending ? text.addingNote : text.addNoteSubmit}
				</button>
				<Done message={added ? text.noteAdded : null} />
			</div>
		</form>
	);
}

function DeleteDialog({
	report,
	onClose,
	onDeleted,
}: {
	report: ReportDetail;
	onClose: () => void;
	onDeleted: (number: number) => void;
}) {
	const remove = useDeleteReport(report.id);
	return (
		<Dialog title={text.deleteTitle(report.number)} onClose={onClose}>
			<p className="warning">{text.deleteBody}</p>
			<FormAlert error={remove.error} />
			<div className="actions">
				<button
					type="button"
					className="btn danger"
					disabled={remove.isPending}
					onClick={() => remove.mutate(undefined, { onSuccess: () => onDeleted(report.number) })}
				>
					{remove.isPending ? text.deleting : text.deleteSubmit}
				</button>
				<CancelButton onClick={onClose} />
			</div>
		</Dialog>
	);
}
