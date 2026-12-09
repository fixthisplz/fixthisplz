import { describe, expect, it } from "vitest";
import { bestTextColor, contrast, luminance } from "../src/shared/contrast.js";

describe("luminance", () => {
	it("is 0 for black and 1 for white (WCAG 2.2)", () => {
		expect(luminance("#000000")).toBe(0);
		expect(luminance("#ffffff")).toBe(1);
	});
});

describe("contrast", () => {
	it("is 21:1 for black on white, whatever the order", () => {
		expect(contrast("#000000", "#FFFFFF")).toBe(21);
		expect(contrast("#ffffff", "#000000")).toBe(21);
	});
});

describe("bestTextColor", () => {
	it.each([
		["#6825D5", "#ffffff"],
		["#FFE066", "#000000"],
		["#000000", "#ffffff"],
		["#ffffff", "#000000"],
	])("on %s is %s", (background, text) => {
		expect(bestTextColor(background)).toBe(text);
	});

	// Why the hub needs no contrast refusal on the widget's colours: the better of black or white is never under
	// √21 ≈ 4.58:1, above both 4.5:1 for text and 3:1 for an icon.
	it("reaches 4.5:1 on every colour", () => {
		let lowest = 21;
		for (let red = 0; red < 256; red += 3) {
			for (let green = 0; green < 256; green += 3) {
				for (let blue = 0; blue < 256; blue += 3) {
					const color = `#${[red, green, blue].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
					lowest = Math.min(lowest, contrast(color, bestTextColor(color)));
				}
			}
		}

		expect(lowest).toBeGreaterThanOrEqual(4.5);
	});
});
