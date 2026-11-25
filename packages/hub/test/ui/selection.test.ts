import { describe, expect, it } from "vitest";
import type { Assignee } from "../../src/shared/reports.js";
import { assigneesInAll, assigneesInAny, selectRows } from "../../src/ui/selection.js";

const ROWS = [10, 11, 12, 13, 14];

describe("selectRows", () => {
	it("checks or unchecks the row clicked alone, without Shift or a previous click", () => {
		expect([...selectRows(new Set([10]), ROWS, 12, true, null)]).toEqual([10, 12]);
		expect([...selectRows(new Set([10, 12]), ROWS, 10, false, null)]).toEqual([12]);
	});

	it("sets every row from the last one clicked to this one, in either direction", () => {
		expect([...selectRows(new Set(), ROWS, 13, true, 11)].sort()).toEqual([11, 12, 13]);
		expect([...selectRows(new Set(ROWS), ROWS, 11, false, 14)].sort()).toEqual([10]);
	});

	it("checks the row alone when the last one clicked is no longer shown", () => {
		expect([...selectRows(new Set(), ROWS, 12, true, 99)]).toEqual([12]);
	});
});

const ADA: Assignee = { id: "ada", name: "Ada" };
const BOB: Assignee = { id: "bob", name: "Bob" };
const CY: Assignee = { id: "cy", name: "Cy" };

describe("assigneesInAll", () => {
	it("keeps those who can be assigned in every list, in the first list's order", () => {
		expect(
			assigneesInAll([
				[BOB, ADA, CY],
				[ADA, BOB],
			]),
		).toEqual([BOB, ADA]);
		expect(assigneesInAll([[ADA], [BOB]])).toEqual([]);
		expect(assigneesInAll([])).toEqual([]);
	});
});

describe("assigneesInAny", () => {
	it("keeps everyone once, by name", () => {
		expect(
			assigneesInAny([
				[CY, ADA],
				[BOB, ADA],
			]),
		).toEqual([ADA, BOB, CY]);
	});
});
