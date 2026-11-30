import { describe, expect, it } from "vitest";
import { plural } from "../src/shared/plural.js";

const reports = { one: "report", other: "reports" };
const signalements = { one: "signalement", other: "signalements" };

describe("plural", () => {
	it("counts 0 as plural in English", () => {
		expect([0, 1, 2].map((count) => plural("en", count, reports))).toEqual(["reports", "report", "reports"]);
	});

	it("counts 0 as singular in French", () => {
		expect([0, 1, 2].map((count) => plural("fr", count, signalements))).toEqual([
			"signalement",
			"signalement",
			"signalements",
		]);
	});
});
