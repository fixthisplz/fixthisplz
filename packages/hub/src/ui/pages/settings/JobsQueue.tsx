import { useSearchParams } from "react-router";
import { type JobEntry, type JobKindGroup, type JobState, jobKinds, jobStates } from "../../../shared/jobs.js";
import { FormAlert } from "../../FormAlert.js";
import { formatDateTime } from "../../format.js";
import { canCancel, canRetry, jobSummaryText, jobsSearch, parseJobFilters } from "../../jobs.js";
import { useCancelJob, useJobs, useRetryJob } from "../../jobs-queries.js";
import { messages } from "../../messages.js";
import { Section } from "../../Section.js";
import { Select } from "../../Select.js";

const text = messages.jobs;
const kindOptions = [
	{ value: "", label: text.allKinds },
	...jobKinds.map((kind) => ({ value: kind, label: text.kinds[kind] })),
];

/** A job's state: its name after a dot of its colour (styles.css `.state-dot`). */
function JobStateName({ state }: { state: JobState }) {
	return (
		<span className="state-dot" data-state={state}>
			{text.states[state]}
		</span>
	);
}

/**
 * Settings → Jobs' queue view (spec §10.5): a counter per state that filters the list (pressed again, it clears), a
 * kind filter, both in the address; the jobs 50 at a time with Retry now and Cancel where they apply; the recurring
 * jobs apart.
 */
export function JobsQueue() {
	const [search, setSearch] = useSearchParams();
	const filters = parseJobFilters(search);
	const jobs = useJobs(filters);
	const first = jobs.data?.pages[0];
	const listed = jobs.data?.pages.flatMap((page) => page.jobs) ?? [];
	const filter = (change: { state?: JobState; kind?: JobKindGroup }) =>
		setSearch(new URLSearchParams(jobsSearch({ ...filters, ...change })), { replace: true });

	return (
		<Section title={text.title}>
			<p className="hint">{text.intro}</p>
			<div className="job-filters">
				<fieldset className="job-counts">
					<legend className="sr">{text.counters}</legend>
					{jobStates.map((state) => (
						<button
							key={state}
							type="button"
							className="btn job-count"
							aria-pressed={filters.state === state}
							aria-label={text.countLabel(text.states[state], first?.counts[state] ?? 0)}
							onClick={() => filter({ state: filters.state === state ? undefined : state })}
						>
							<JobStateName state={state} />
							<strong>{first?.counts[state] ?? "…"}</strong>
						</button>
					))}
				</fieldset>
				<Select
					label={text.kind}
					value={filters.kind ?? ""}
					options={kindOptions}
					onChange={(kind) => filter({ kind: (kind || undefined) as JobKindGroup | undefined })}
				/>
				<button type="button" className="btn" disabled={jobs.isFetching} onClick={() => void jobs.refetch()}>
					{text.refresh}
				</button>
			</div>
			<FormAlert error={jobs.error} />
			{jobs.isPending ? <p className="muted">{messages.loading}</p> : null}
			{first && listed.length === 0 ? (
				<p className="muted">{filters.state || filters.kind ? text.emptyFiltered : text.empty}</p>
			) : null}
			{listed.length > 0 ? (
				<div className="table-wrap">
					<table className="team jobs" aria-label={text.title}>
						<thead>
							<tr>
								<th scope="col">{text.job}</th>
								<th scope="col">{text.state}</th>
								<th scope="col">{text.attempts}</th>
								<th scope="col">{text.nextAttempt}</th>
								<th scope="col">{text.lastError}</th>
								<th scope="col">
									<span className="sr">{text.actions}</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{listed.map((job) => (
								<JobRow key={job.id} job={job} />
							))}
						</tbody>
					</table>
				</div>
			) : null}
			{jobs.hasNextPage ? (
				<div className="actions">
					<button
						type="button"
						className="btn"
						disabled={jobs.isFetchingNextPage}
						onClick={() => void jobs.fetchNextPage()}
					>
						{text.showMore}
					</button>
				</div>
			) : null}
			{first?.recurring.length ? (
				<>
					<h4 className="jobs-recurring">{text.recurringTitle}</h4>
					<p className="hint">{text.recurringIntro}</p>
					<div className="table-wrap">
						<table className="team" aria-label={text.recurringTitle}>
							<thead>
								<tr>
									<th scope="col">{text.job}</th>
									<th scope="col">{text.state}</th>
									<th scope="col">{text.nextRun}</th>
									<th scope="col">{text.lastError}</th>
								</tr>
							</thead>
							<tbody>
								{first.recurring.map((job) => (
									<tr key={job.id}>
										<td>{text.kinds[job.kind]}</td>
										<td data-label={text.state}>
											<JobStateName state={job.state} />
										</td>
										<td data-label={text.nextRun}>
											<time dateTime={job.nextRunAt}>{formatDateTime(job.nextRunAt)}</time>
										</td>
										<td className="mono" data-label={text.lastError}>
											{job.lastError ?? text.none}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</>
			) : null}
		</Section>
	);
}

/** One job: what it does, its state, attempts, next attempt, last error, and Retry now or Cancel. */
function JobRow({ job }: { job: JobEntry }) {
	const retry = useRetryJob();
	const cancel = useCancelJob();
	const summary = jobSummaryText(job.summary);
	return (
		<tr>
			<td className="job-summary">{summary}</td>
			<td data-label={text.state}>
				<JobStateName state={job.state} />
			</td>
			<td data-label={text.attempts}>{text.attemptsOf(job.attempts, job.maxAttempts)}</td>
			<td data-label={text.nextAttempt}>
				{job.nextAttemptAt ? <time dateTime={job.nextAttemptAt}>{formatDateTime(job.nextAttemptAt)}</time> : text.none}
			</td>
			<td className="mono" data-label={text.lastError}>
				{job.lastError ?? text.none}
			</td>
			<td className="end">
				<span className="row-actions">
					{canRetry(job.state) ? (
						<button
							type="button"
							className="btn"
							disabled={retry.isPending}
							aria-label={text.retryLabel(summary)}
							onClick={() => retry.mutate(job.id)}
						>
							{text.retry}
						</button>
					) : null}
					{canCancel(job.state) ? (
						<button
							type="button"
							className="btn"
							disabled={cancel.isPending}
							aria-label={text.cancelLabel(summary)}
							onClick={() => cancel.mutate(job.id)}
						>
							{text.cancel}
						</button>
					) : null}
				</span>
				<FormAlert error={retry.error ?? cancel.error} />
			</td>
		</tr>
	);
}
