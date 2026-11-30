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

describe("the unread counts", () => {
	// The rail's count of new reports and the bell's count of unread notifications.
	describe.each([".count", ".bell-count"])("%s", (selector) => {
		it.each(Object.entries(themes))("reaches 4.5:1 in the %s theme, with token colours", (_theme, tokens) => {
			const badge = declarations(selector);
			const background = badge.get("background") ?? "";
			const color = badge.get("color") ?? "";

			expect([background, color].every((value) => value.startsWith("var(--"))).toBe(true);
			expect(contrast(resolve(background, tokens), resolve(color, tokens))).toBeGreaterThanOrEqual(4.5);
		});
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

/** `color-mix(in srgb, first share%, second)` of two `#rrggbb` colours. */
function mix(first: string, second: string, share: number): string {
	const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
	const mixed = [1, 3, 5].map((at) => Math.round(channel(first, at) * share + channel(second, at) * (1 - share)));
	return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

describe("the board's columns", () => {
	// A column's background mixes the lavender into the page's paper, under its count, notes and "Show more".
	it.each(Object.entries(themes))(
		"keep text at 4.5:1 and the drop outline at 3:1 on their background, %s theme",
		(_theme, tokens) => {
			const share = /^color-mix\(in srgb, var\(--lav\) (\d+)%, transparent\)$/.exec(
				declarations(".col").get("background") ?? "",
			)?.[1];
			expect(share).toBeDefined();
			const background = mix(resolve("var(--lav)", tokens), resolve("var(--paper)", tokens), Number(share) / 100);

			for (const text of ["--ink", "--muted"])
				expect(contrast(resolve(`var(${text})`, tokens), background)).toBeGreaterThanOrEqual(4.5);
			expect(contrast(resolve("var(--purple)", tokens), background)).toBeGreaterThanOrEqual(3);
		},
	);
});

describe("the theme blocks", () => {
	it("the system's dark theme is the switch's dark theme", () => {
		const start = css.indexOf("@media (prefers-color-scheme: dark)");
		const media = css.slice(css.indexOf("{", css.indexOf(":root:not", start)) + 1, css.indexOf("}", start));
		const tokens = new Map(
			media
				.split(";")
				.map((line) => line.split(":").map((part) => part.trim()))
				.filter((pair): pair is [string, string] => pair.length === 2 && pair[0] !== "")
				.map(([name, value]) => [name, value]),
		);
		expect(tokens).toEqual(themes.dark);
	});
});

/** The surfaces text and marks sit on. */
const SURFACES = ["--paper", "--surface", "--lav"];

/**
 * Every token pair the dashboard uses (spec §13): text, muted text, the accent and the state colours used as text
 * (a danger button, a field's error, a log level, the ✓ of a saved change) at 4.5:1 on every surface; the rail's
 * text, the text on the accent and on the unread count; the focus ring, the state dots and priority edges, and the
 * edge of a form field at 3:1 (WCAG 1.4.11).
 */
const PAIRS: { foreground: string; backgrounds: string[]; ratio: number }[] = [
	...["--ink", "--muted", "--purple", "--red", "--orange", "--green"].map((foreground) => ({
		foreground,
		backgrounds: SURFACES,
		ratio: 4.5,
	})),
	{ foreground: "--rail-ink", backgrounds: ["--rail"], ratio: 4.5 },
	{ foreground: "--on-purple", backgrounds: ["--purple", "--red"], ratio: 4.5 },
	...["--focus", "--muted"].map((foreground) => ({ foreground, backgrounds: SURFACES, ratio: 3 })),
];

describe("every token pair", () => {
	for (const [theme, tokens] of Object.entries(themes)) {
		for (const { foreground, backgrounds, ratio } of PAIRS) {
			for (const background of backgrounds) {
				it(`${foreground} on ${background} reaches ${ratio}:1 in the ${theme} theme`, () => {
					expect(
						contrast(resolve(`var(${foreground})`, tokens), resolve(`var(${background})`, tokens)),
					).toBeGreaterThanOrEqual(ratio);
				});
			}
		}
	}
});

describe("the rail's group headings", () => {
	// Drawn in --rail-ink at full strength: an opacity would take them under 4.5:1 on the rail.
	it("keep the rail's text colour", () => {
		const heading = declarations(".rail h2");

		expect(heading.get("color")).toBe("var(--rail-ink)");
		expect(heading.has("opacity")).toBe(false);
	});
});

describe("form fields", () => {
	// Their edge is what shows where to type (WCAG 1.4.11): a token the table above holds at 3:1.
	it.each(['input:not([type="hidden"])', ".composer textarea", ".select-button", ".date-group", ".search"])(
		"%s is drawn with --muted",
		(selector) => {
			expect(declarations(selector).get("border")).toBe("1px solid var(--muted)");
		},
	);
});
