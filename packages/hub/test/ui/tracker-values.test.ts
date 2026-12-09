import { describe, expect, it } from "vitest";
import type { Project } from "../../src/shared/projects.js";
import type { Priority } from "../../src/shared/reports.js";
import { messages } from "../../src/ui/messages.js";
import { scopedValues, valueEntry, valuesOf } from "../../src/ui/tracker-values.js";

const priority = (projectId: number, key: string, position: number, label: string | null = null): Priority => ({
	projectId,
	key,
	label,
	color: "grey",
	position,
	isDefault: false,
});
const project = (id: number, name: string): Project => ({
	id,
	name,
	color: "purple",
	createdAt: "2026-11-24T10:00:00.000Z",
	archivedAt: null,
	rights: { reports: "write", settings: "none", notifications: "none" },
	key: null,
	masking: null,
	widgetDisplay: null,
});
const PROJECTS = new Map([
	[1, project(1, "Shop")],
	[2, project(2, "Garden")],
]);
// The hub answers by project, then position.
const PRIORITIES = [
	priority(1, "normal", 0),
	priority(1, "high", 1),
	priority(2, "normal", 0),
	priority(2, "board", 1, "Board"),
];

describe("valuesOf", () => {
	it("keeps one project's values, in their order", () => {
		expect(valuesOf(PRIORITIES, 2).map(({ key }) => key)).toEqual(["normal", "board"]);
		expect(valuesOf(undefined, 2)).toEqual([]);
	});
});

describe("scopedValues", () => {
	it("names each value after its project, by project name then position, valued {projectId}:{key}", () => {
		expect(scopedValues(PRIORITIES, PROJECTS, messages.priorities).map(({ value, label }) => [value, label])).toEqual([
			["2:normal", "Garden - Normal"],
			["2:board", "Garden - Board"],
			["1:normal", "Shop - Normal"],
			["1:high", "Shop - High"],
		]);
	});

	it("names a project the dashboard does not know by its id", () => {
		const [only] = scopedValues([priority(9, "low", 0)], PROJECTS, messages.priorities);
		expect(only?.label).toBe(`${messages.team.unknownProject(9)} - Low`);
	});
});

describe("valueEntry", () => {
	it("finds the entry a filter value names: a {projectId}:{key} token, or a key in the project given", () => {
		expect(valueEntry(PRIORITIES, "2:board", null)).toBe(PRIORITIES[3]);
		expect(valueEntry(PRIORITIES, "high", 1)).toBe(PRIORITIES[1]);
		expect(valueEntry(PRIORITIES, "high", 2)).toBeUndefined();
	});

	it("takes the first project's entry for a key without a project", () => {
		expect(valueEntry(PRIORITIES, "normal", null)).toBe(PRIORITIES[0]);
	});
});
