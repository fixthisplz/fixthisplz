import { INBOX_STATUSES, type InboxStatus } from "../shared/inbox.js";
import type { Project } from "../shared/projects.js";

/** The inbox's filters, kept in the address (`?project=3&status=new`); null means every project or both statuses. */
export interface InboxFilters {
	project: number | null;
	status: InboxStatus | null;
}

/** The filters an address asks for; a value the inbox cannot use counts as not set. */
export function parseInboxFilters(search: URLSearchParams): InboxFilters {
	const project = Number(search.get("project"));
	const status = search.get("status");
	return {
		project: Number.isSafeInteger(project) && project > 0 ? project : null,
		status: INBOX_STATUSES.find((key) => key === status) ?? null,
	};
}

/** The address query of a set of filters, `""` when none is set; `parseInboxFilters()` reads it back. */
export function inboxSearch(filters: InboxFilters): string {
	const search = new URLSearchParams();
	if (filters.project !== null) search.set("project", String(filters.project));
	if (filters.status !== null) search.set("status", filters.status);
	const query = search.toString();
	return query ? `?${query}` : "";
}

/** The API path of a page of the inbox: the reports to triage, newest first, after `cursor` when given. */
export function inboxReportsPath(filters: InboxFilters, cursor: string | null): string {
	const search = new URLSearchParams({ inbox: "true", sort: "newest" });
	if (filters.project !== null) search.set("project", String(filters.project));
	if (filters.status !== null) search.set("status", filters.status);
	if (cursor !== null) search.set("cursor", cursor);
	return `/reports?${search}`;
}

/**
 * The row a key moves the focus to in a list of `count` rows (Down, Up, Home, End), from `index` (-1 when none has
 * it); null for any other key, which the browser keeps (Enter opens the row's link).
 */
export function nextRowIndex(index: number, key: string, count: number): number | null {
	const last = count - 1;
	switch (key) {
		case "ArrowDown":
			return Math.min(index + 1, last);
		case "ArrowUp":
			return Math.max(index - 1, 0);
		case "Home":
			return 0;
		case "End":
			return last;
		default:
			return null;
	}
}

/** The rail's count of unread reports: nothing at 0, then the number, capped at 99+. */
export function unreadBadge(count: number): string {
	if (count === 0) return "";
	return count > 99 ? "99+" : String(count);
}

/** A status's or priority's name: the label the hub gives, else the dashboard's name for its key, else the key. */
export function trackerLabel(entry: { key: string; label: string | null }, names: Record<string, string>): string {
	return entry.label ?? names[entry.key] ?? entry.key;
}

/** The path and query of a reported page (`/checkout?step=2`); an address that does not parse, as it is. */
export function pagePath(url: string): string {
	try {
		const { pathname, search } = new URL(url);
		return readable(`${pathname}${search}`);
	} catch {
		return url;
	}
}

/** `new URL()` percent-encodes what the widget sent decoded (the redaction's "…", accents); undo it when it can. */
function readable(path: string): string {
	try {
		return decodeURI(path);
	} catch {
		return path;
	}
}

/** The projects whose reports the user can read: the inbox's project filter. */
export function reportProjects(projects: Project[]): Project[] {
	return projects.filter(({ rights }) => rights.reports !== "none");
}

/** What an empty inbox says, and where it leads to connect a site. */
export type InboxEmptyState =
	| { kind: "noProjectAdmin" }
	| { kind: "noProjectMember" }
	| { kind: "noMatch" }
	| { kind: "nothingToTriage"; widgetLink: string };

/**
 * The empty inbox's message: without a project whose reports the user reads, how to get one; with filters, that
 * nothing matches; else how to connect a site, leading to the Widget topic of the only project whose settings the user
 * reads, or to the projects list.
 */
export function inboxEmptyState({
	projects,
	filtered,
	isAdmin,
}: {
	projects: Project[];
	filtered: boolean;
	isAdmin: boolean;
}): InboxEmptyState {
	if (reportProjects(projects).length === 0) return { kind: isAdmin ? "noProjectAdmin" : "noProjectMember" };
	if (filtered) return { kind: "noMatch" };
	const withWidget = projects.filter(({ key }) => key !== null);
	const only = withWidget.length === 1 ? withWidget[0] : undefined;
	return { kind: "nothingToTriage", widgetLink: only ? `/projects/${only.id}/widget` : "/projects" };
}
