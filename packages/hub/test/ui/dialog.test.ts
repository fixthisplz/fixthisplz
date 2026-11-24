import { describe, expect, it } from "vitest";
import { isUserClose } from "../../src/ui/Dialog.js";

describe("isUserClose", () => {
	it("takes a close of the dialog still on the page as the user's", () => {
		expect(isUserClose({ open: false, isConnected: true })).toBe(true);
	});

	it("ignores a close event that arrives once the dialog is open again (StrictMode runs the effect twice)", () => {
		expect(isUserClose({ open: true, isConnected: true })).toBe(false);
	});

	it("ignores a close event that arrives after the dialog left the page", () => {
		expect(isUserClose({ open: false, isConnected: false })).toBe(false);
	});
});
