import { describe, expect, it } from "vitest";
import { DEFAULT_DELIVERY_SETTINGS } from "../../src/shared/settings-values.js";
import {
	boundsText,
	changedFields,
	DELIVERY_SECTIONS,
	delayText,
	fromSeconds,
	fromTextValues,
	resizeDelays,
	toSeconds,
	toTextValues,
} from "../../src/ui/settings-form.js";

describe("resizeDelays", () => {
	it("adds copies of the last delay when the attempts go up, in a new array", () => {
		const delays = [60, 300];
		expect(resizeDelays(delays, 5, 60)).toEqual([60, 300, 300, 300]);
		expect(delays).toEqual([60, 300]);
	});

	it("drops the last delays when the attempts go down", () => {
		expect(resizeDelays([60, 300, 1800], 2, 60)).toEqual([60]);
	});

	it("gives no delay for one attempt, and starts again from the first one given when there is none", () => {
		expect(resizeDelays([60, 300], 1, 60)).toEqual([]);
		expect(resizeDelays([], 3, 60)).toEqual([60, 60]);
	});

	it("keeps the list as it is when it already fits", () => {
		expect(resizeDelays([60, 300], 3, 60)).toEqual([60, 300]);
	});
});

describe("toSeconds and fromSeconds", () => {
	it("converts a value in a unit to seconds", () => {
		expect(toSeconds(5, "min")).toBe(300);
		expect(toSeconds(2, "h")).toBe(7200);
		expect(toSeconds(45, "s")).toBe(45);
	});

	it("gives the largest unit the seconds are a whole number of", () => {
		expect(fromSeconds(7200)).toEqual({ value: 2, unit: "h" });
		expect(fromSeconds(5400)).toEqual({ value: 90, unit: "min" });
		expect(fromSeconds(90)).toEqual({ value: 90, unit: "s" });
	});
});

describe("delayText", () => {
	it("writes a delay short, in its largest whole unit", () => {
		expect(delayText(60)).toBe("1 min");
		expect(delayText(43200)).toBe("12 h");
		expect(delayText(45)).toBe("45 s");
	});
});

describe("changedFields", () => {
	const current = DEFAULT_DELIVERY_SETTINGS;

	it("keeps only the values that differ, lists compared by content", () => {
		const draft = {
			...current,
			concurrency: 8,
			jobsRetentionDays: null,
			retryDelaysSeconds: [...current.retryDelaysSeconds],
		};
		expect(changedFields(current, draft)).toEqual({ concurrency: 8, jobsRetentionDays: null });
	});

	it("is empty when nothing changed", () => {
		expect(changedFields(current, { ...current })).toEqual({});
	});

	it("compares any section's values", () => {
		expect(changedFields({ enabled: true, dailyKept: 7 }, { enabled: false, dailyKept: 7 })).toEqual({
			enabled: false,
		});
	});
});

describe("boundsText", () => {
	it("writes the bounds and the default compactly", () => {
		expect(boundsText({ min: 1, max: 20 }, 6)).toBe("1-20 · default 6");
	});

	it("adds the unit to the bounds and to a number default, not to a text one", () => {
		expect(boundsText({ min: 1, max: 30 }, 5, "seconds")).toBe("1-30 seconds · default 5 seconds");
		expect(boundsText({ min: 1, max: 60 }, "FixThisPlz", "characters")).toBe("1-60 characters · default FixThisPlz");
	});

	it("says when a value can be kept forever, or all of them kept", () => {
		expect(boundsText({ min: 1, max: 365, orForever: true }, 30, "days")).toBe(
			"1-365 days · default 30 days · or keep forever",
		);
		expect(boundsText({ min: 10, max: 1000, orForever: true }, 100, "", "or keep them all")).toBe(
			"10-1000 · default 100 · or keep them all",
		);
	});
});

describe("DELIVERY_SECTIONS", () => {
	it("shows the maintenance hour with the other Jobs values", () => {
		expect(DELIVERY_SECTIONS.jobs).toContain("maintenanceHourUtc");
	});

	it("shows every delivery value in exactly one section", () => {
		const shown = Object.values(DELIVERY_SECTIONS).flat();
		expect([...shown].sort()).toEqual(Object.keys(DEFAULT_DELIVERY_SETTINGS).sort());
	});
});

describe("toTextValues and fromTextValues", () => {
	it("turn the chosen numbers into text and back, keep forever as null", () => {
		const values: Record<"a" | "b" | "c", number | null> = { a: 5, b: null, c: 7 };
		const typed = toTextValues(values, ["a", "b"]);
		expect(typed).toEqual({ a: "5", b: null });
		expect(fromTextValues(typed)).toEqual({ a: 5, b: null });
	});
});
