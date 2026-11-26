import type { InfiniteData } from "@tanstack/react-query";
import type { ReportSummary } from "../shared/reports.js";
import type { ListFilters } from "./report-list.js";

/** A column's reports as the cache holds them: the pages read so far (`useListReports()`). */
export type ReportPages = InfiniteData<{ reports: ReportSummary[]; nextCursor: string | null }>;

/**
 * The filters of one board column: the list's (shared in the address), for that status alone instead of the list's
 * statuses, in the column's own order (`board`) instead of the list's.
 */
export function columnFilters(filters: ListFilters, status: string): ListFilters {
	return { ...filters, statuses: [status], sort: "board" };
}

/**
 * The card a moved card goes right after once dropped at `point` of a column (`ids`, in order): `point` is where it
 * is dropped, before the card at that index (`ids.length` for the end, beyond it clamped there). Null for the top;
 * undefined when, in its own column, it would stay where it is. A card of another column always moves.
 */
export function positionAfter(ids: readonly number[], id: number, point: number): number | null | undefined {
	const index = ids.indexOf(id);
	if (index >= 0 && (point === index || point === index + 1)) return undefined;
	const at = Math.min(point, ids.length);
	return at === 0 ? null : (ids[at - 1] ?? null);
}

/**
 * A column with a card moved to the top (`after` null) or right after another one, each page keeping its size; as it
 * was when either card is not in it, undefined for a column not read yet.
 */
export function reorderedColumn(
	data: ReportPages | undefined,
	id: number,
	after: number | null,
): ReportPages | undefined {
	if (!data) return data;
	const all = data.pages.flatMap((page) => page.reports);
	const moved = all.find((report) => report.id === id);
	const others = all.filter((report) => report.id !== id);
	const at = after === null ? 0 : others.findIndex((report) => report.id === after) + 1;
	if (!moved || (after !== null && at === 0)) return data;
	const order = others.toSpliced(at, 0, moved);
	let start = 0;
	return {
		...data,
		pages: data.pages.map((page) => {
			const reports = order.slice(start, start + page.reports.length);
			start += page.reports.length;
			return { ...page, reports };
		}),
	};
}

/** The card right before this one in its column, across pages; null when it is first, missing or not read yet. */
export function previousCard(data: ReportPages | undefined, id: number): number | null {
	const all = data?.pages.flatMap((page) => page.reports) ?? [];
	return all[all.findIndex((report) => report.id === id) - 1]?.id ?? null;
}

/** A column without this card, wherever its page; undefined for a column not read yet. */
export function withoutReport(data: ReportPages | undefined, id: number): ReportPages | undefined {
	if (!data) return data;
	return {
		...data,
		pages: data.pages.map((page) => ({ ...page, reports: page.reports.filter((report) => report.id !== id) })),
	};
}

/**
 * A column with this card right after the card `after`, its page growing by one, or first (`after` null, or not in the
 * column); undefined for a column not read yet.
 */
export function withReport(
	data: ReportPages | undefined,
	report: ReportSummary,
	after: number | null,
): ReportPages | undefined {
	if (!data) return data;
	const holder = data.pages.findIndex((page) => page.reports.some(({ id }) => id === after));
	const target = Math.max(holder, 0);
	return {
		...data,
		pages: data.pages.map((page, index) => {
			if (index !== target) return page;
			const at = holder < 0 ? 0 : page.reports.findIndex(({ id }) => id === after) + 1;
			return { ...page, reports: page.reports.toSpliced(at, 0, report) };
		}),
	};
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
