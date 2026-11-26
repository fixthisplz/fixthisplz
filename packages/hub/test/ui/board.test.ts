import { describe, expect, it } from "vitest";
import type { ReportSummary } from "../../src/shared/reports.js";
import {
	columnCount,
	columnFilters,
	nextColumn,
	positionAfter,
	previousCard,
	type ReportPages,
	reorderedColumn,
	withoutReport,
	withReport,
} from "../../src/ui/board.js";
import { NO_LIST_FILTERS } from "../../src/ui/report-list.js";

const report = (id: number, status = "new"): ReportSummary => ({
	id,
	projectId: 1,
	number: id,
	excerpt: `Report ${id}`,
	pageUrl: "https://shop.example.com/",
	status,
	priority: "normal",
	createdAt: "2026-11-24T10:00:00.000Z",
	hasScreenshot: false,
	assignee: null,
});
const pages = (...lists: ReportSummary[][]): ReportPages => ({
	pages: lists.map((reports, index) => ({ reports, nextCursor: index < lists.length - 1 ? `c${index}` : null })),
	pageParams: lists.map((_, index) => (index === 0 ? null : `c${index - 1}`)),
});
const ids = (data: ReportPages | undefined) => data?.pages.map((page) => page.reports.map(({ id }) => id));

describe("columnFilters", () => {
	it("narrows the list's filters to one status, in the column's own order, whatever the list's", () => {
		const filters = {
			...NO_LIST_FILTERS,
			project: 3,
			statuses: ["new", "seen"],
			priority: "high",
			sort: "oldest" as const,
		};

		expect(columnFilters(filters, "fixed")).toEqual({
			...NO_LIST_FILTERS,
			project: 3,
			statuses: ["fixed"],
			priority: "high",
			sort: "board",
		});
	});
});

describe("positionAfter", () => {
	const column = [1, 2, 3, 4];

	it("gives the card a moved one goes right after, or null for the top", () => {
		expect(positionAfter(column, 3, 0)).toBeNull();
		expect(positionAfter(column, 1, 3)).toBe(3);
		expect(positionAfter(column, 1, 4)).toBe(4);
		expect(positionAfter(column, 4, 1)).toBe(1);
	});

	it("gives undefined when the card would stay where it is", () => {
		expect(positionAfter(column, 2, 1)).toBeUndefined();
		expect(positionAfter(column, 2, 2)).toBeUndefined();
	});

	it("always moves a card of another column: null for the top, else the card before the point", () => {
		expect(positionAfter(column, 9, 0)).toBeNull();
		expect(positionAfter(column, 9, 2)).toBe(2);
		expect(positionAfter(column, 9, 4)).toBe(4);
		expect(positionAfter(column, 9, 7)).toBe(4);
		expect(positionAfter([], 9, 0)).toBeNull();
	});
});

describe("previousCard", () => {
	it("gives the card right before this one, across pages, and null for the first, a missing card or column", () => {
		const column = pages([report(1), report(2)], [report(3)]);
		expect(previousCard(column, 3)).toBe(2);
		expect(previousCard(column, 1)).toBeNull();
		expect(previousCard(column, 9)).toBeNull();
		expect(previousCard(undefined, 1)).toBeNull();
	});
});

describe("reorderedColumn", () => {
	it("puts a card at the top of its column", () => {
		expect(ids(reorderedColumn(pages([report(1), report(2)], [report(3)]), 3, null))).toEqual([[3, 1], [2]]);
	});

	it("puts a card right after another one, the pages keeping their sizes", () => {
		expect(ids(reorderedColumn(pages([report(1), report(2)], [report(3)]), 1, 3))).toEqual([[2, 3], [1]]);
	});

	it("changes nothing for a card dropped where it is", () => {
		expect(ids(reorderedColumn(pages([report(1), report(2), report(3)]), 2, 1))).toEqual([[1, 2, 3]]);
	});

	it("leaves a column not read yet alone", () => {
		expect(reorderedColumn(undefined, 1, null)).toBeUndefined();
	});
});

describe("withoutReport and withReport", () => {
	it("takes a card out of whichever page holds it", () => {
		expect(ids(withoutReport(pages([report(1), report(2)], [report(3)]), 3))).toEqual([[1, 2], []]);
	});

	it("puts a card first in a column", () => {
		expect(ids(withReport(pages([report(1)], [report(2)]), report(9, "fixed"), null))).toEqual([[9, 1], [2]]);
	});

	it("puts a card right after another one, whichever page holds it", () => {
		const column = pages([report(1), report(2)], [report(3), report(4)]);
		expect(ids(withReport(column, report(9, "fixed"), 1))).toEqual([
			[1, 9, 2],
			[3, 4],
		]);
		expect(ids(withReport(column, report(9, "fixed"), 2))).toEqual([
			[1, 2, 9],
			[3, 4],
		]);
		expect(ids(withReport(column, report(9, "fixed"), 3))).toEqual([
			[1, 2],
			[3, 9, 4],
		]);
	});

	it("puts a card first when the one it goes after is not in the column", () => {
		expect(ids(withReport(pages([report(1)]), report(9, "fixed"), 7))).toEqual([[9, 1]]);
	});

	it("leaves a column not read yet alone", () => {
		expect(withoutReport(undefined, 1)).toBeUndefined();
		expect(withReport(undefined, report(1), null)).toBeUndefined();
	});
});

describe("nextColumn", () => {
	it.each([
		[1, "ArrowRight", 2],
		[1, "ArrowLeft", 0],
		[3, "ArrowRight", 3],
		[0, "ArrowLeft", 0],
		[2, "Home", 0],
		[1, "End", 3],
		[1, "ArrowDown", null],
	])("from column %i, %s goes to %s of 4", (index, key, next) => {
		expect(nextColumn(index, key, 4)).toBe(next);
	});
});

describe("columnCount", () => {
	it("counts the cards shown, with a plus while more remain", () => {
		expect(columnCount(3, false)).toBe("3");
		expect(columnCount(50, true)).toBe("50+");
	});
});
