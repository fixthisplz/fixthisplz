import type { ReportElement } from "@fixthisplz/schema";
import type { Assignee, Priority, ReportActivityEntry, Status } from "../shared/reports.js";
import { API_BASE } from "./api.js";
import { trackerLabel } from "./inbox.js";
import { messages } from "./messages.js";

/** Where a status stands against the report's: before it in the flow, the report's own, or not reached. */
export type TrackState = "passed" | "here" | "ahead";

export interface TrackStep {
	status: Status;
	state: TrackState;
}

/**
 * The status track of a report (the mockup's): the flow runs through the statuses in board order up to the first
 * done one (`new` … `fixed`); the other done statuses (`wont_fix`, `duplicate`) stand apart as ends. Steps before
 * the report's status in the flow are passed; a report at an end left the flow, so none is.
 */
export function statusTrack(statuses: Status[], current: string): { flow: TrackStep[]; ends: TrackStep[] } {
	const ordered = statuses.toSorted((a, b) => a.position - b.position);
	const firstDone = ordered.findIndex(({ isDone }) => isDone);
	const flowLength = firstDone === -1 ? ordered.length : firstDone + 1;
	const here = ordered.findIndex(({ key }) => key === current);
	const stateOf = (index: number): TrackState => {
		if (index === here) return "here";
		return here !== -1 && here < flowLength && index < here ? "passed" : "ahead";
	};
	const steps = ordered.map((status, index) => ({ status, state: stateOf(index) }));
	return { flow: steps.slice(0, flowLength), ends: steps.slice(flowLength) };
}

/** The address to link a reported page to: only an http or https one (spec §9); null for anything else. */
export function pageHref(url: string): string | null {
	try {
		const { protocol } = new URL(url);
		return protocol === "http:" || protocol === "https:" ? url : null;
	} catch {
		return null;
	}
}

/** A viewport as `1280 × 720`; any other text as it is. */
export function formatViewport(viewport: string): string {
	const size = /^(\d+)x(\d+)$/.exec(viewport);
	return size ? `${size[1]} × ${size[2]}` : viewport;
}

/** The longest name or text `describeElement()` quotes, `…` included. */
const ELEMENT_LABEL_LENGTH = 80;

/** The picked element as `button “Pay”`: its tag, then its accessible name or else its text, shortened. */
export function describeElement(element: ReportElement): string {
	const label = (element.name || element.text).trim();
	if (!label) return element.tag;
	const chars = Array.from(label);
	const shown = chars.length > ELEMENT_LABEL_LENGTH ? `${chars.slice(0, ELEMENT_LABEL_LENGTH - 1).join("")}…` : label;
	return `${element.tag} “${shown}”`;
}

/**
 * What a history entry says and who did it: null for the reporter's own entry (`created`), "Former member" for an
 * author whose account is gone (spec §5.1). Statuses and priorities by their `trackerLabel()` names, assignees by
 * `assigneeName()`; a note is its text as written.
 */
export function activityText(
	entry: ReportActivityEntry,
	statuses: Status[] | undefined,
	priorities: Priority[] | undefined,
	assignees: Assignee[] | undefined,
): { author: string | null; text: string } {
	const text = messages.report.activity;
	if (entry.kind === "created") return { author: null, text: text.created };
	const author = entry.user?.name ?? text.formerMember;
	const name = (entries: (Status | Priority)[] | undefined, names: Record<string, string>, key: string | null) => {
		const value = key ?? "";
		return trackerLabel(entries?.find((found) => found.key === value) ?? { key: value, label: null }, names);
	};
	switch (entry.kind) {
		case "status":
			return {
				author,
				text: text.status(
					name(statuses, messages.statuses, entry.fromValue),
					name(statuses, messages.statuses, entry.toValue),
				),
			};
		case "priority":
			return {
				author,
				text: text.priority(
					name(priorities, messages.priorities, entry.fromValue),
					name(priorities, messages.priorities, entry.toValue),
				),
			};
		case "assignee":
			return {
				author,
				text: text.assignee(assigneeName(entry.fromValue, assignees), assigneeName(entry.toValue, assignees)),
			};
		case "note":
			return { author, text: entry.body ?? "" };
		case "note_deleted":
			return { author, text: text.noteDeleted };
	}
}

/** The report pane's history tabs: every entry, the changes (and deleted notes), or the notes. */
export type ActivityTab = "all" | "activity" | "notes";

/** The history entries a tab shows, in their order. */
export function activityOfTab(entries: ReportActivityEntry[], tab: ActivityTab): ReportActivityEntry[] {
	if (tab === "all") return entries;
	return entries.filter(({ kind }) => (kind === "note") === (tab === "notes"));
}

/**
 * Who a user id names among a project's `assignees`: "Nobody" for null, "No longer on the project" for an id the list
 * does not hold (access removed, account deleted).
 */
export function assigneeName(id: string | null, assignees: Assignee[] | undefined): string {
	if (id === null) return messages.report.nobody;
	return assignees?.find((person) => person.id === id)?.name ?? messages.report.noAccess;
}

/** The private route of a report's screenshot; the session cookie goes with the image request. */
export function screenshotUrl(reportId: number): string {
	return `${API_BASE}/reports/${reportId}/screenshot.jpg`;
}
