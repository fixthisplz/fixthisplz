import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Spec §9: WCAG 2.2 AA contrast in both themes, checked here on the dashboard's stylesheet itself.
const css = readFileSync(new URL("../../src/ui/styles.css", import.meta.url), "utf8");

/** The declarations of the first rule whose selector is exactly `selector`. */
function declarations(selector: string): Map<string, string> {
	const start = css.indexOf(`\n${selector} {`);
	if (start === -1) throw new Error(`No rule ${selector}`);
	const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
	return new Map(
		body
			.split(";")
			.map((line) => line.split(":").map((part) => part.trim()))
			.filter((pair): pair is [string, string] => pair.length === 2 && pair[0] !== "")
			.map(([name, value]) => [name, value]),
	);
}

const themes = { light: declarations(":root"), dark: declarations(':root[data-theme="dark"]') };

/** A colour value, `var(--token)` read from the theme. */
function resolve(value: string, tokens: Map<string, string>): string {
	const token = /^var\((--[a-z-]+)\)$/.exec(value)?.[1];
	return token ? resolve(tokens.get(token) ?? "", tokens) : value;
}

/** The relative luminance of a `#rrggbb` colour (WCAG 2.2). */
function luminance(hex: string): number {
	const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
		const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
		return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first: string, second: string): number {
	const [darker, lighter] = [luminance(first), luminance(second)].sort((a, b) => a - b);
	return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

describe("the rail's unread count", () => {
	it.each(Object.entries(themes))("reaches 4.5:1 in the %s theme, with token colours", (_theme, tokens) => {
		const badge = declarations(".count");
		const background = badge.get("background") ?? "";
		const color = badge.get("color") ?? "";

		expect([background, color].every((value) => value.startsWith("var(--"))).toBe(true);
		expect(contrast(resolve(background, tokens), resolve(color, tokens))).toBeGreaterThanOrEqual(4.5);
	});
});

describe("the checkbox", () => {
	it.each(Object.entries(themes))(
		"reaches 3:1 in the %s theme: its box, and its check mark on it",
		(_theme, tokens) => {
			const box = declarations('input[type="checkbox"]');
			const checked = declarations('input[type="checkbox"]:checked');
			const mark = declarations('input[type="checkbox"]::before');
			const border = (box.get("border") ?? "").split(" ").at(-1) ?? "";

			expect(contrast(resolve(border, tokens), resolve(box.get("background") ?? "", tokens))).toBeGreaterThanOrEqual(3);
			expect(
				contrast(resolve(mark.get("background") ?? "", tokens), resolve(checked.get("background") ?? "", tokens)),
			).toBeGreaterThanOrEqual(3);
		},
	);
});
