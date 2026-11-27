import { listSorts, type ReportSort } from "../shared/inbox.js";
import { MAX_SEARCH_LENGTH } from "../shared/limits.js";
import { API_BASE } from "./api.js";

/**
 * The reports list's filters, kept in the address: one project, any of several statuses, one priority, the days
 * of creation (`YYYY-MM-DD`, both included), the search as typed, one assignee (a user id, or `UNASSIGNED`), and
 * the order (one of `listSorts` in the address; `board` only for a board column). Null or empty (a blank search too)
 * means not filtered.
 */
export interface ListFilters {
	project: number | null;
	statuses: string[];
	priority: string | null;
	sort: ReportSort;
	from: string | null;
	to: string | null;
	q: string;
	assignee: string | null;
}

/** The `assignee` filter's value for the reports assigned to nobody, as the API takes it. */
export const UNASSIGNED = "none";

export const NO_LIST_FILTERS: ListFilters = {
	project: null,
	statuses: [],
	priority: null,
	sort: "newest",
	from: null,
	to: null,
	q: "",
	assignee: null,
};

// The longest status or priority key the API accepts.
const MAX_KEY_LENGTH = 100;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Local midnight of a `YYYY-MM-DD` day, `days` later; undefined when it is no such day (`2026-02-30`). */
export function localMidnight(day: string, days = 0): Date | undefined {
	const [, year, month, date] = DAY.exec(day)?.map(Number) ?? [];
	if (year === undefined || month === undefined || date === undefined) return undefined;
	const midnight = localDay(year, month - 1, date);
	if (midnight.getMonth() !== month - 1 || midnight.getDate() !== date) return undefined;
	return localDay(year, month - 1, date + days);
}

// `new Date(year, …)` reads the years 0 to 99 as 1900 to 1999; `setFullYear()` does not.
function localDay(year: number, monthIndex: number, date: number): Date {
	const day = new Date(2000, 0, 1);
	day.setFullYear(year, monthIndex, date);
	return day;
}

const keyOrNull = (value: string | null) =>
	value !== null && value !== "" && value.length <= MAX_KEY_LENGTH ? value : null;
/** A `YYYY-MM-DD` day of an address, or null when it is no such day. */
export const dayOrNull = (value: string | null) => (value !== null && localMidnight(value) ? value : null);

/** The filters an address asks for; a value the list cannot use counts as not set. */
export function parseListFilters(search: URLSearchParams): ListFilters {
	const project = Number(search.get("project"));
	const sort = search.get("sort");
	const statuses = search.getAll("status").flatMap((value) => keyOrNull(value) ?? []);
	return {
		project: Number.isSafeInteger(project) && project > 0 ? project : null,
		statuses: [...new Set(statuses)],
		priority: keyOrNull(search.get("priority")),
		sort: listSorts.find((key) => key === sort) ?? "newest",
		from: dayOrNull(search.get("from")),
		to: dayOrNull(search.get("to")),
		q: (search.get("q") ?? "").slice(0, MAX_SEARCH_LENGTH),
		assignee: keyOrNull(search.get("assignee")),
	};
}

/** The address query of a set of filters, `""` when none is set and the order is the default one. */
export function listSearch(filters: ListFilters): string {
	const search = new URLSearchParams();
	if (filters.project !== null) search.set("project", String(filters.project));
	for (const status of filters.statuses) search.append("status", status);
	if (filters.priority !== null) search.set("priority", filters.priority);
	if (filters.from !== null) search.set("from", filters.from);
	if (filters.to !== null) search.set("to", filters.to);
	if (isSearching(filters)) search.set("q", filters.q);
	if (filters.assignee !== null) search.set("assignee", filters.assignee);
	if (filters.sort !== NO_LIST_FILTERS.sort) search.set("sort", filters.sort);
	const query = search.toString();
	return query ? `?${query}` : "";
}

// Whether the search holds more than spaces; the address keeps it as typed, so typing on after a space keeps it.
const isSearching = (filters: ListFilters) => filters.q.trim() !== "";

// The API's query for the filters and the order. The days become date-times at the browser's local midnight, the
// last day included (`to` is the next day's midnight, which the API excludes).
function apiQuery(filters: ListFilters): URLSearchParams {
	const search = new URLSearchParams({ sort: filters.sort });
	if (filters.project !== null) search.set("project", String(filters.project));
	for (const status of filters.statuses) search.append("status", status);
	if (filters.priority !== null) search.set("priority", filters.priority);
	const from = filters.from === null ? undefined : localMidnight(filters.from);
	const to = filters.to === null ? undefined : localMidnight(filters.to, 1);
	if (from) search.set("from", from.toISOString());
	if (to) search.set("to", to.toISOString());
	if (isSearching(filters)) search.set("q", filters.q);
	if (filters.assignee !== null) search.set("assignee", filters.assignee);
	return search;
}

/** The API path of a page of the list, after `cursor` when given. */
export function listReportsPath(filters: ListFilters, cursor: string | null): string {
	const search = apiQuery(filters);
	if (cursor !== null) search.set("cursor", cursor);
	return `/reports?${search}`;
}

/** The CSV export of every report the filters keep, in their order: a link the browser downloads. */
export function listExportUrl(filters: ListFilters): string {
	return `${API_BASE}/reports.csv?${apiQuery(filters)}`;
}

/** Whether any filter narrows the list (the order does not). */
export function isListFiltered(filters: ListFilters): boolean {
	const { project, statuses, priority, from, to, assignee } = filters;
	return (
		project !== null ||
		statuses.length > 0 ||
		priority !== null ||
		from !== null ||
		to !== null ||
		assignee !== null ||
		isSearching(filters)
	);
}

/** The chosen statuses with this one added, or removed when it was chosen. */
export function toggleStatus(statuses: string[], status: string): string[] {
	return statuses.includes(status) ? statuses.filter((key) => key !== status) : [...statuses, status];
}

/**
 * The filters once the project filter becomes `project`: a project's statuses and priority are its keys while it is
 * filtered, and `{projectId}:{key}` values without a project filter. The chosen project's values become its keys,
 * a key of the project left becomes its value, and other projects' values are dropped (a key with no project stays).
 */
export function withProject(filters: ListFilters, project: number | null): ListFilters {
	const scoped = (value: string) =>
		filters.project === null || value.includes(":") ? value : `${filters.project}:${value}`;
	const kept = (value: string): string | null => {
		const token = scoped(value);
		if (project === null || !token.includes(":")) return token;
		const prefix = `${project}:`;
		return token.startsWith(prefix) ? token.slice(prefix.length) : null;
	};
	return {
		...filters,
		project,
		statuses: filters.statuses.flatMap((status) => kept(status) ?? []),
		priority: filters.priority === null ? null : kept(filters.priority),
	};
}
