import type { InfiniteData } from "@tanstack/react-query";
import type { ReportSummary } from "../shared/reports.js";
import { type ListFilters, NO_LIST_FILTERS, parseListFilters } from "./report-list.js";

/** A column's reports as the cache holds them: the pages read so far (`useListReports()`). */
export type ReportPages = InfiniteData<{ reports: ReportSummary[]; nextCursor: string | null }>;

/** The board's filters in the address: project, assignee and search; the columns are the statuses. */
export function parseBoardFilters(search: URLSearchParams): ListFilters {
	const { project, assignee, q } = parseListFilters(search);
	return { ...NO_LIST_FILTERS, project, assignee, q };
}

/** The list filters of one column: the board's, for that status alone. */
export function columnFilters(filters: ListFilters, status: string): ListFilters {
	return { ...filters, statuses: [status] };
}

/** A column without this card, wherever its page; undefined for a column not read yet. */
export function withoutReport(data: ReportPages | undefined, id: number): ReportPages | undefined {
	if (!data) return data;
	return {
		...data,
		pages: data.pages.map((page) => ({ ...page, reports: page.reports.filter((report) => report.id !== id) })),
	};
}

/** A column with this card first; it takes its place in the column's order when the column is read again. */
export function withReport(data: ReportPages | undefined, report: ReportSummary): ReportPages | undefined {
	if (!data) return data;
	const [first, ...others] = data.pages;
	if (!first) return data;
	return { ...data, pages: [{ ...first, reports: [report, ...first.reports] }, ...others] };
}

/**
 * The column a key moves a picked-up card to among `count` (Left, Right, Home, End), from `index`; null for any other
 * key.
 */
export function nextColumn(index: number, key: string, count: number): number | null {
	switch (key) {
		case "ArrowLeft":
			return Math.max(index - 1, 0);
		case "ArrowRight":
			return Math.min(index + 1, count - 1);
		case "Home":
			return 0;
		case "End":
			return count - 1;
		default:
			return null;
	}
}

/** A column's count in its heading: the cards shown, with `+` while more remain to show. */
export function columnCount(shown: number, more: boolean): string {
	return more ? `${shown}+` : String(shown);
}
