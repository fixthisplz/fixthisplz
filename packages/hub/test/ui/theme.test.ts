import { describe, expect, it } from "vitest";
import { effectiveTheme, parseTheme } from "../../src/ui/theme.js";

describe("parseTheme", () => {
	it("keeps light and dark", () => {
		expect(parseTheme("light")).toBe("light");
		expect(parseTheme("dark")).toBe("dark");
	});

	it("reads anything else as no choice", () => {
		expect(parseTheme(null)).toBeNull();
		expect(parseTheme("blue")).toBeNull();
	});
});

describe("effectiveTheme", () => {
	it("follows the system when the user has not chosen", () => {
		expect(effectiveTheme(null, true)).toBe("dark");
		expect(effectiveTheme(null, false)).toBe("light");
	});

	it("follows the user's choice over the system", () => {
		expect(effectiveTheme("light", true)).toBe("light");
		expect(effectiveTheme("dark", false)).toBe("dark");
	});
});
