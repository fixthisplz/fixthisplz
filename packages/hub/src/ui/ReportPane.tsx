import type { ReportContext } from "@fixthisplz/schema";
import { useEffect, useId } from "react";
import type { Priority, ReportDetail, Status } from "../shared/reports.js";
import { ProjectDot } from "./ColorField.js";
import { FormAlert } from "./FormAlert.js";
import { formatAge, formatDateTime } from "./format.js";
import { errorMessage, messages } from "./messages.js";
import { useProjects } from "./project-queries.js";
import { BrowserLog, ReportFacts } from "./ReportFacts.js";
import { ReportScreenshot } from "./ReportScreenshot.js";
import { activityText } from "./report.js";
import { usePriorities, useReport, useReportActivity, useReportWrite, useStatuses } from "./report-queries.js";
import { Select } from "./Select.js";
import { StatusTrack } from "./StatusTrack.js";
import { priorityOptions } from "./TrackerLabel.js";

const text = messages.report;

/**
 * The report open in the inbox (spec §9), beside the list on a wide screen, as its own view on a narrow one: the
 * description and reporter, the status track, the screenshot, where it happened, what the browser saw, the raw
 * context, the priority and the history. Opening a `new` report marks it seen with an explicit, idempotent POST, so
 * reading or prefetching the report never changes it. Changing the status or priority needs reports: write.
 */
export function ReportPane({ reportId }: { reportId: number }) {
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
	return <ReportView report={report.data} seenError={seen.error} />;
}

function ReportView({ report, seenError }: { report: ReportDetail; seenError: Error | null }) {
	const headingId = useId();
	const project = useProjects().data?.find(({ id }) => id === report.projectId);
	const statuses = useStatuses().data;
	const priorities = usePriorities().data;
	const change = useReportWrite(report.id);
	const canWrite = project?.rights.reports === "write";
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
					<History reportId={report.id} statuses={statuses} priorities={priorities} />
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
									onChange={(priority) => {
										if (!change.isPending) change.mutate({ priority });
									}}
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
				</aside>
			</div>
		</article>
	);
}

function History({
	reportId,
	statuses,
	priorities,
}: {
	reportId: number;
	statuses: Status[] | undefined;
	priorities: Priority[] | undefined;
}) {
	const activity = useReportActivity(reportId);
	const now = new Date();
	return (
		<section className="report-section" aria-labelledby="report-history">
			<h3 id="report-history">{text.history}</h3>
			{activity.isPending ? <p className="muted">{messages.loading}</p> : null}
			{activity.isError ? <p className="alert">{errorMessage(activity.error)}</p> : null}
			{activity.data ? (
				<ol className="timeline">
					{activity.data.map((entry) => {
						const { author, text: line } = activityText(entry, statuses, priorities);
						return (
							<li key={entry.id} className="event">
								<time className="when" dateTime={entry.at} title={formatDateTime(entry.at)}>
									{formatAge(entry.at, now)}
								</time>
								<span>{author ? `${author} · ${line}` : line}</span>
							</li>
						);
					})}
				</ol>
			) : null}
		</section>
	);
}
