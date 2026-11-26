import type { HubNotification } from "../shared/hub-notifications.js";
import { trackerLabel } from "./inbox.js";
import { messages } from "./messages.js";
import { listSearch, NO_LIST_FILTERS } from "./report-list.js";

const text = messages.bell;

/** A notification as one line (spec §10.2): "Ada assigned you #12 · Shop", "Ada moved 3 of your reports to Fixed · Shop". */
export function notificationText(item: HubNotification): string {
	const actor = item.actor?.name ?? text.formerMember;
	const numbers = item.reports.map((report) => report.number);
	const project = item.project.name;
	switch (item.kind) {
		case "assigned":
			return text.assigned(actor, numbers, project);
		case "mentioned":
			return text.mentioned(actor, numbers[0] ?? 0, project);
		case "new_report":
			return text.newReport(numbers[0] ?? 0, project);
		case "status_changed":
			return text.statusChanged(
				actor,
				numbers,
				item.status ? trackerLabel(item.status, messages.statuses) : "",
				project,
			);
	}
}

/** Where a notification leads: its report, or for a bulk change the list of the project's reports assigned to `me`. */
export function notificationHref(item: HubNotification, me: string): string {
	const [only, ...others] = item.reports;
	if (only && others.length === 0) return `/reports/${only.id}`;
	return `/reports${listSearch({ ...NO_LIST_FILTERS, project: item.project.id, assignee: me })}`;
}
