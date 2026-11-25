import { describe, expect, it } from "vitest";
import type { ReportSummary } from "../../src/shared/reports.js";
import {
	columnCount,
	columnFilters,
	nextColumn,
	parseBoardFilters,
	type ReportPages,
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

describe("parseBoardFilters", () => {
	it("keeps the project, the assignee and the search, and nothing the board has no field for", () => {
		const search = new URLSearchParams("project=3&assignee=none&q=pay&status=fixed&priority=high&sort=oldest");

		expect(parseBoardFilters(search)).toEqual({ ...NO_LIST_FILTERS, project: 3, assignee: "none", q: "pay" });
	});
});

describe("columnFilters", () => {
	it("narrows the board's filters to one status", () => {
		expect(columnFilters({ ...NO_LIST_FILTERS, project: 3 }, "fixed")).toEqual({
			...NO_LIST_FILTERS,
			project: 3,
			statuses: ["fixed"],
		});
	});
});

describe("withoutReport and withReport", () => {
	it("takes a card out of whichever page holds it", () => {
		expect(ids(withoutReport(pages([report(1), report(2)], [report(3)]), 3))).toEqual([[1, 2], []]);
	});

	it("puts a card first in a column", () => {
		expect(ids(withReport(pages([report(1)], [report(2)]), report(9, "fixed")))).toEqual([[9, 1], [2]]);
	});

	it("leaves a column not read yet alone", () => {
		expect(withoutReport(undefined, 1)).toBeUndefined();
		expect(withReport(undefined, report(1))).toBeUndefined();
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
