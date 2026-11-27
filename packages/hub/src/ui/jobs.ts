import type { JobKindGroup, JobState, JobSummary } from "../shared/jobs.js";
import { messages } from "./messages.js";

const text = messages.jobs;

/** A job in a few words, without any secret: "E-mail · Assigned → Ada", "Webhook Slack · Shop · report.created". */
export function jobSummaryText(summary: JobSummary): string {
	if (summary.kind === "email") {
		const what = `${text.kinds.email} · ${text.templates[summary.template]}`;
		if (summary.template === "invitation") return what;
		return `${what} → ${summary.recipient ?? text.deletedAccount}`;
	}
	if (summary.kind === "webhook") {
		if (!summary.format) return `${text.kinds.webhook} · ${text.deletedWebhook}`;
		const parts = [`${text.kinds.webhook} ${text.formats[summary.format]}`, summary.project ?? text.deletedProject];
		return [...parts, ...(summary.event ? [summary.event] : [])].join(" · ");
	}
	if (summary.kind === "event")
		return [text.kinds.event, summary.type, summary.project ?? text.deletedProject].join(" · ");
	return summary.task === "maintenance"
		? text.kinds.maintenance
		: `${text.kinds.maintenance} · ${text.tasks[summary.task]}`;
}

/** The Jobs view's filters, as the address holds them (`?state=dead&kind=email`). */
export interface JobViewFilters {
	state?: JobState;
	kind?: JobKindGroup;
}

const isState = (value: string | null): value is JobState => value !== null && value in text.states;
const isKind = (value: string | null): value is JobKindGroup => value !== null && value in text.kinds;

/** The filters of an address's query, an unknown value left out. */
export function parseJobFilters(search: URLSearchParams): JobViewFilters {
	const state = search.get("state");
	const kind = search.get("kind");
	return { ...(isState(state) ? { state } : {}), ...(isKind(kind) ? { kind } : {}) };
}

/** The query of these filters, with its `?`, or "" without any. */
export function jobsSearch(filters: JobViewFilters): string {
	const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== undefined)).toString();
	return query ? `?${query}` : "";
}

/** Whether Retry now applies: a dead job, or a retry scheduled. */
export const canRetry = (state: JobState): boolean => state === "dead" || state === "retrying";

/** Whether Cancel applies: a pending job, or a retry scheduled. */
export const canCancel = (state: JobState): boolean => state === "pending" || state === "retrying";
