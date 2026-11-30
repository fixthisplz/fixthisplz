import { describe, expect, it } from "vitest";
import { expiresAtOf, expiryChoices, latestExpiryDay } from "../../src/ui/api-keys.js";

const NOW = new Date("2026-11-27T10:00:00.000Z");
const DAY = 86_400_000;

describe("expiryChoices()", () => {
	it("offers 30 days, 90 days, a year and a date within the longest lifetime, never only without one", () => {
		expect(expiryChoices(365)).toEqual(["30", "90", "365", "date"]);
		expect(expiryChoices(100)).toEqual(["30", "90", "date"]);
		expect(expiryChoices(7)).toEqual(["date"]);
		expect(expiryChoices(null)).toEqual(["30", "90", "365", "date", "never"]);
	});
});

describe("expiresAtOf()", () => {
	it("counts the days from now, ends a chosen day at its last millisecond, and never expires for never", () => {
		expect(expiresAtOf("90", null, NOW)).toBe(new Date(NOW.getTime() + 90 * DAY).toISOString());
		expect(expiresAtOf("date", "2027-01-15", NOW)).toBe(new Date(2027, 0, 15, 23, 59, 59, 999).toISOString());
		expect(expiresAtOf("never", null, NOW)).toBeNull();
	});
});

describe("latestExpiryDay()", () => {
	it("is the last day a chosen date stays within the longest lifetime, or none without one", () => {
		expect(latestExpiryDay(30, NOW)).toBe("2026-12-26");
		expect(latestExpiryDay(null, NOW)).toBeNull();
	});
});
