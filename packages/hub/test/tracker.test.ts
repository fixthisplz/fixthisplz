import { describe, expect, it } from "vitest";
import { keyFromLabel } from "../src/server/tracker.js";

describe("keyFromLabel", () => {
	it("makes a lowercase key of letters, digits and underscores, accents removed", () => {
		expect(keyFromLabel("  Prêt à tester ! ", new Set(), "status")).toBe("pret_a_tester");
	});

	it("cuts the key to 20 characters without a trailing underscore", () => {
		expect(keyFromLabel("Waiting for the customer", new Set(), "status")).toBe("waiting_for_the_cust");
		expect(keyFromLabel("Waiting for the cust omer", new Set(), "status")).toBe("waiting_for_the_cust");
		expect(keyFromLabel("Waiting for the cus tomer", new Set(), "status")).toBe("waiting_for_the_cus");
	});

	it("numbers the key until it is free, still within 20 characters", () => {
		expect(keyFromLabel("Fixed", new Set(["fixed", "fixed_2"]), "status")).toBe("fixed_3");
		expect(keyFromLabel("Waiting for the customer", new Set(["waiting_for_the_cust"]), "status")).toBe(
			"waiting_for_the_cu_2",
		);
	});

	it("falls back on the list's word when the label has no latin letter or digit", () => {
		expect(keyFromLabel("緊急", new Set(), "priority")).toBe("priority");
		expect(keyFromLabel("!!!", new Set(["priority"]), "priority")).toBe("priority_2");
	});
});
