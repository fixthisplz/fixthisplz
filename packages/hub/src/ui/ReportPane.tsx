import type { ReportContext } from "@fixthisplz/schema";
import { type ReactNode, useEffect, useId, useState } from "react";
import type { ReportDetail } from "../shared/reports.js";
import { ActivityFeed } from "./ActivityFeed.js";
import { ProjectDot } from "./ColorField.js";
import { CancelButton, Dialog } from "./Dialog.js";
import { FormAlert } from "./FormAlert.js";
import { formatAge, formatDateTime } from "./format.js";
import { errorMessage, messages } from "./messages.js";
import { useProjects } from "./project-queries.js";
import { BrowserLog, ReportFacts } from "./ReportFacts.js";
import { ReportScreenshot } from "./ReportScreenshot.js";
import { UNASSIGNED } from "./report-list.js";
import {
	type ReportWrite,
	useAssignees,
	useDeleteReport,
	usePriorities,
	useReport,
	useReportWrite,
	useStatuses,
} from "./report-queries.js";
import { SearchSelect } from "./SearchSelect.js";
import { Select } from "./Select.js";
import { StatusTrack } from "./StatusTrack.js";
import { Tip } from "./Tip.js";
import { trackerOptions } from "./TrackerLabel.js";
import { valuesOf } from "./tracker-values.js";

const text = messages.report;

/**
 * The report open in the inbox (spec §9), beside the list on a wide screen, as its own view on a narrow one: the
 * description and reporter, the status track, the screenshot, where it happened, what the browser saw, the raw
 * context, the priority, the assignee, the history with the team's notes (`ActivityFeed`), and deletion, with the
 * report's own project's statuses and priorities. Opening a `new` report marks it seen with an explicit, idempotent
 * POST, so reading or prefetching the report never changes it. Every change needs reports: write; without it the pane
 * is read-only. `onDeleted` gets the report's number once it is deleted; the ✕ button calls `onClose`.
 */
export function ReportPane({
	reportId,
	onDeleted,
	onClose,
}: {
	reportId: number;
	onDeleted: (number: number) => void;
	onClose: () => void;
}) {
	const report = useReport(reportId);
	const seen = useReportWrite(reportId);
	const { mutate: markSeen, isIdle: notMarkedYet } = seen;
	const status = report.data?.status;

	useEffect(() => {
		if (status === "new" && notMarkedYet) markSeen({ seen: true });
	}, [status, notMarkedYet, markSeen]);

	const close = (
		<button type="button" className="btn icon pane-close" aria-label={text.closePane} onClick={onClose}>
			<span aria-hidden="true">✕</span>
		</button>
	);
	if (report.isPending) return <p className="muted">{messages.loading}</p>;
	if (report.isError) {
		return (
			<div className="list-note">
				{close}
				<p className="alert">{errorMessage(report.error)}</p>
				<button type="button" className="btn" onClick={() => void report.refetch()}>
					{messages.retry}
				</button>
			</div>
		);
	}
	return <ReportView report={report.data} seenError={seen.error} onDeleted={onDeleted} close={close} />;
}

function ReportView({
	report,
	seenError,
	onDeleted,
	close,
}: {
	report: ReportDetail;
	seenError: Error | null;
	onDeleted: (number: number) => void;
	/** The ✕ button. */
	close: ReactNode;
}) {
	const headingId = useId();
	const project = useProjects().data?.find(({ id }) => id === report.projectId);
	const allStatuses = useStatuses().data;
	const allPriorities = usePriorities().data;
	const statuses = valuesOf(allStatuses, report.projectId);
	const priorities = valuesOf(allPriorities, report.projectId);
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
	const reporter = reporterLine(report);
	// Neither new (still to triage) nor done, and nobody on it (spec §9's `one-owner` tip).
	const needsOwner =
		report.assigneeId === null &&
		report.status !== "new" &&
		statuses.find(({ key }) => key === report.status)?.isDone === false;

	return (
		<article className="report-pane" aria-labelledby={headingId}>
			<header>
				<p className="byline">
					{project ? <ProjectDot color={project.color} /> : null}
					{project?.name ?? messages.team.unknownProject(report.projectId)}
				</p>
				<h2 id={headingId}>{text.title(report.number)}</h2>
				{close}
			</header>
			{report.anonymisedAt ? (
				<p className="notice" role="note">
					{text.anonymised(formatDateTime(report.anonymisedAt))}
				</p>
			) : null}
			<p className="quote">{report.description}</p>
			<p className="byline">
				{reporter ? `${reporter} · ` : null}
				<time dateTime={report.createdAt} title={formatDateTime(report.createdAt)}>
					{formatAge(report.createdAt)}
				</time>
			</p>

			<FormAlert error={change.error ?? seenError} />
			{allStatuses ? (
				<StatusTrack
					statuses={statuses}
					current={report.status}
					busy={change.isPending}
					onChange={canWrite ? (status) => change.mutate({ status }) : undefined}
				/>
			) : null}
			{canWrite && report.status === "duplicate" ? <Tip id="duplicate-note" /> : null}

			{report.screenshotMissing ? (
				<p className="muted shot-gone">{text.screenshotMissing}</p>
			) : report.hasScreenshot ? (
				<ReportScreenshot reportId={report.id} number={report.number} capture={context.capture} />
			) : report.screenshotRemovedAt && !report.anonymisedAt ? (
				<p className="muted shot-gone">{text.screenshotRemoved}</p>
			) : null}

			<ReportFacts context={context} pageUrl={report.pageUrl} anonymised={report.anonymisedAt !== null} />

			<div className="report-cols">
				<div>
					{report.anonymisedAt ? null : <BrowserLog context={context} />}
					<ActivityFeed
						reportId={report.id}
						projectId={report.projectId}
						canWrite={canWrite}
						statuses={statuses}
						priorities={priorities}
						assignees={assignees}
					/>
				</div>
				<aside className="report-side" aria-label={text.properties}>
					{canWrite && needsOwner ? <Tip id="one-owner" /> : null}
					{canWrite ? <Tip id="priority-impact" /> : null}
					<dl>
						<div className="field">
							<dt>{text.priority}</dt>
							<dd>
								<Select
									label={text.priority}
									hideLabel
									value={report.priority}
									options={trackerOptions(priorities, "priority")}
									// Not disabled while saving: the field has the focus, which a disabled one drops to the page.
									disabled={!canWrite || !allPriorities}
									onChange={(priority) => write({ priority })}
								/>
							</dd>
						</div>
						<div className="field">
							<dt>{text.assignee}</dt>
							<dd>
								<SearchSelect
									label={text.assignee}
									hideLabel
									value={report.assigneeId ?? UNASSIGNED}
									options={[
										{ value: UNASSIGNED, label: text.nobody },
										...(assignees ?? []).map(({ id, name }) => ({ value: id, label: name })),
									]}
									disabled={!canWrite || !assignees}
									onChange={(id) => write({ assigneeId: id === UNASSIGNED ? null : id })}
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

// Who reported it: their e-mail, why it is gone (retention), or that none was left; nothing for an anonymised report,
// whose banner says it.
function reporterLine(report: ReportDetail): string | null {
	if (report.reporterEmail) return text.from(report.reporterEmail);
	if (report.anonymisedAt) return null;
	return report.reporterEmailRemovedAt ? text.emailRemoved : text.anonymous;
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
