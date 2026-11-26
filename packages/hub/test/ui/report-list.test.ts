import { describe, expect, it } from "vitest";
import {
	isListFiltered,
	type ListFilters,
	listExportUrl,
	listReportsPath,
	listSearch,
	NO_LIST_FILTERS,
	parseListFilters,
	toggleStatus,
	withProject,
} from "../../src/ui/report-list.js";

const FILTERS: ListFilters = {
	project: 3,
	statuses: ["confirmed", "in_progress"],
	priority: "high",
	sort: "priority",
	from: "2026-11-01",
	to: "2026-11-24",
	q: "pay button",
	assignee: "none",
};

/** The ISO date-time of local midnight on that day, as the date inputs mean it. */
const localMidnight = (year: number, month: number, day: number) => new Date(year, month - 1, day).toISOString();

describe("parseListFilters", () => {
	it("reads every filter and the sort from the address", () => {
		const search = new URLSearchParams(
			"project=3&status=confirmed&status=in_progress&priority=high&sort=priority&from=2026-11-01&to=2026-11-24&q=pay+button&assignee=none",
		);

		expect(parseListFilters(search)).toEqual(FILTERS);
	});

	it("answers no filter and the newest first for an empty address", () => {
		expect(parseListFilters(new URLSearchParams(""))).toEqual(NO_LIST_FILTERS);
		expect(NO_LIST_FILTERS).toEqual({
			project: null,
			statuses: [],
			priority: null,
			sort: "newest",
			from: null,
			to: null,
			q: "",
			assignee: null,
		});
	});

	it("ignores values the list cannot use", () => {
		const search = new URLSearchParams(
			"project=0&status=&status=fixed&status=fixed&priority=&sort=random&from=2026-02-30&to=yesterday",
		);

		expect(parseListFilters(search)).toEqual({ ...NO_LIST_FILTERS, statuses: ["fixed"] });
	});

	it("keeps a search as typed, cut at 200 characters, and ignores an empty assignee", () => {
		const search = new URLSearchParams({ q: `  ${"a".repeat(300)}`, assignee: "" });

		expect(parseListFilters(search)).toEqual({ ...NO_LIST_FILTERS, q: `  ${"a".repeat(198)}` });
	});
});

describe("listSearch", () => {
	it("writes the filters as parseListFilters reads them back", () => {
		const query = listSearch(FILTERS);

		expect(parseListFilters(new URLSearchParams(query))).toEqual(FILTERS);
	});

	it("leaves out what is not set, and the default sort", () => {
		expect(listSearch(NO_LIST_FILTERS)).toBe("");
		expect(listSearch({ ...NO_LIST_FILTERS, statuses: ["fixed"] })).toBe("?status=fixed");
		expect(listSearch({ ...NO_LIST_FILTERS, q: "   " })).toBe("");
		expect(listSearch({ ...NO_LIST_FILTERS, q: "pay " })).toBe("?q=pay+");
	});
});

describe("listReportsPath", () => {
	it("asks for every report the user reads, newest first, by default", () => {
		expect(listReportsPath(NO_LIST_FILTERS, null)).toBe("/reports?sort=newest");
	});

	it("sends the filters, the days as local midnights with the last day included, and the cursor", () => {
		const search = new URLSearchParams(listReportsPath(FILTERS, "abc=").split("?")[1]);

		expect(search.get("sort")).toBe("priority");
		expect(search.get("project")).toBe("3");
		expect(search.getAll("status")).toEqual(["confirmed", "in_progress"]);
		expect(search.getAll("priority")).toEqual(["high"]);
		expect(search.get("from")).toBe(localMidnight(2026, 11, 1));
		expect(search.get("to")).toBe(localMidnight(2026, 11, 25));
		expect(search.get("cursor")).toBe("abc=");
		expect(search.get("q")).toBe("pay button");
		expect(search.get("assignee")).toBe("none");
		expect(search.has("inbox")).toBe(false);
	});

	it("sends no blank search", () => {
		expect(listReportsPath({ ...NO_LIST_FILTERS, q: "  " }, null)).toBe("/reports?sort=newest");
	});

	it("keeps a year below 100 as it is, not as 19xx", () => {
		const filters = parseListFilters(new URLSearchParams("from=0002-11-03&to=0099-01-31"));
		const search = new URLSearchParams(listReportsPath(filters, null).split("?")[1]);
		const from = new Date(search.get("from") ?? "");
		const to = new Date(search.get("to") ?? "");

		expect([from.getFullYear(), from.getMonth(), from.getDate(), from.getHours()]).toEqual([2, 10, 3, 0]);
		expect([to.getFullYear(), to.getMonth(), to.getDate(), to.getHours()]).toEqual([99, 1, 1, 0]);
	});
});

describe("listExportUrl", () => {
	it("is the CSV route with the same filters, search and sort, and no cursor", () => {
		const [path, query] = listExportUrl(FILTERS).split("?");
		const search = new URLSearchParams(query);

		expect(path).toBe("/api/v1/reports.csv");
		expect(search.get("sort")).toBe("priority");
		expect(search.get("q")).toBe("pay button");
		expect(search.get("to")).toBe(localMidnight(2026, 11, 25));
		expect(search.has("cursor")).toBe(false);
		expect(listExportUrl(NO_LIST_FILTERS)).toBe("/api/v1/reports.csv?sort=newest");
	});
});

describe("isListFiltered", () => {
	it("is true when any filter is set, whatever the sort", () => {
		expect(isListFiltered(NO_LIST_FILTERS)).toBe(false);
		expect(isListFiltered({ ...NO_LIST_FILTERS, sort: "oldest" })).toBe(false);
		expect(isListFiltered({ ...NO_LIST_FILTERS, to: "2026-11-24" })).toBe(true);
		expect(isListFiltered({ ...NO_LIST_FILTERS, statuses: ["new"] })).toBe(true);
		expect(isListFiltered({ ...NO_LIST_FILTERS, assignee: "none" })).toBe(true);
		expect(isListFiltered({ ...NO_LIST_FILTERS, q: "pay" })).toBe(true);
		expect(isListFiltered({ ...NO_LIST_FILTERS, q: "  " })).toBe(false);
	});
});

describe("toggleStatus", () => {
	it("adds a status that is not chosen and removes one that is, keeping the others", () => {
		expect(toggleStatus(["new"], "fixed")).toEqual(["new", "fixed"]);
		expect(toggleStatus(["new", "fixed"], "new")).toEqual(["fixed"]);
	});
});

describe("withProject", () => {
	const scoped = { ...NO_LIST_FILTERS, statuses: ["3:fixed", "4:seen", "new"], priority: "3:high" };

	it("keeps the chosen project's values as its keys and drops the other projects' ones", () => {
		expect(withProject(scoped, 3)).toEqual({
			...NO_LIST_FILTERS,
			project: 3,
			statuses: ["fixed", "new"],
			priority: "high",
		});
		expect(withProject(scoped, 5)).toEqual({ ...NO_LIST_FILTERS, project: 5, statuses: ["new"], priority: null });
	});

	it("turns a project's keys back into its values once the project filter is cleared", () => {
		const filters = { ...NO_LIST_FILTERS, project: 3, statuses: ["fixed"], priority: "high" };

		expect(withProject(filters, null)).toEqual({ ...NO_LIST_FILTERS, statuses: ["3:fixed"], priority: "3:high" });
	});

	it("drops a project's keys when another project is chosen", () => {
		const filters = { ...NO_LIST_FILTERS, project: 3, statuses: ["fixed"], priority: "high" };

		expect(withProject(filters, 4)).toEqual({ ...NO_LIST_FILTERS, project: 4 });
	});
});
