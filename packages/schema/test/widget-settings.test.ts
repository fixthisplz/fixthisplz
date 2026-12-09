import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
	type AppearanceSettings,
	DEFAULT_APPEARANCE,
	DEFAULT_DISPLAY,
	DEFAULT_MASKING,
	type DisplaySettings,
	limits,
	parseWidgetSettings,
	widgetLimits,
} from "../src/index.js";

const masking = { enabled: true, keys: ["token", "order"] };
const display: Required<DisplaySettings> = { mode: "reveal", revealDays: 7, linkName: "review-2" };
const appearance: Required<AppearanceSettings> = {
	position: "middle-left",
	label: "Tell us",
	icon: "bug",
	buttonSize: 40,
	buttonColor: "#00aaFF",
	accentColor: "#123456",
	theme: "dark",
	radius: 0,
};

describe("widget settings defaults", () => {
	test("are the spec's", () => {
		assert.deepEqual(DEFAULT_DISPLAY, { mode: "always", revealDays: 30, linkName: "fixthisplz" });
		assert.deepEqual(DEFAULT_APPEARANCE, {
			position: "bottom-right",
			label: "",
			icon: "fixthisplz",
			buttonSize: 52,
			buttonColor: "#6825D5",
			accentColor: "#6825D5",
			theme: "auto",
			radius: 8,
		});
	});

	test("are a valid answer, kept as is", () => {
		const body = { masking: DEFAULT_MASKING, display: DEFAULT_DISPLAY, appearance: DEFAULT_APPEARANCE };
		assert.deepEqual(parseWidgetSettings(body), body);
	});
});

describe("parseWidgetSettings", () => {
	test("accepts a complete answer and one with masking only", () => {
		assert.deepEqual(parseWidgetSettings({ masking, display, appearance }), { masking, display, appearance });
		assert.deepEqual(parseWidgetSettings({ masking: { enabled: false, keys: [] } }), {
			masking: { enabled: false, keys: [] },
		});
	});

	test("accepts partial display and appearance: the hub sends only what differs from the defaults", () => {
		assert.deepEqual(parseWidgetSettings({ masking, display: { mode: "hidden" }, appearance: { radius: 24 } }), {
			masking,
			display: { mode: "hidden" },
			appearance: { radius: 24 },
		});
		assert.deepEqual(parseWidgetSettings({ masking, display: {}, appearance: {} }), {
			masking,
			display: {},
			appearance: {},
		});
	});

	test("normalizes the masking words", () => {
		assert.deepEqual(parseWidgetSettings({ masking: { enabled: true, keys: [" Token "] } }), {
			masking: { enabled: true, keys: ["token"] },
		});
	});

	test("ignores unknown keys, at the top and inside each part", () => {
		assert.deepEqual(
			parseWidgetSettings({
				masking,
				display: { mode: "hidden", later: 1 },
				appearance: { radius: 2, later: 1 },
				x: 1,
			}),
			{ masking, display: { mode: "hidden" }, appearance: { radius: 2 } },
		);
	});

	test("gives nothing for a body that is not an object", () => {
		for (const bad of [null, "x", 1, []]) {
			assert.deepEqual(parseWidgetSettings(bad), {}, JSON.stringify(bad));
		}
	});

	test("drops an invalid masking and keeps display and appearance", () => {
		for (const bad of [
			undefined,
			null,
			{ enabled: "yes", keys: [] },
			{ enabled: true },
			{ enabled: true, keys: "token" },
			{ enabled: true, keys: [1] },
			{ enabled: true, keys: ["a b"] },
			{ enabled: true, keys: Array.from({ length: limits.maskedParams + 1 }, (_, i) => `k${i}`) },
		]) {
			assert.deepEqual(
				parseWidgetSettings({ masking: bad, display, appearance }),
				{ display, appearance },
				JSON.stringify(bad),
			);
		}
	});

	test("drops a display that is not an object and keeps masking and appearance", () => {
		for (const bad of [null, "always", []]) {
			assert.deepEqual(parseWidgetSettings({ masking, display: bad, appearance }), { masking, appearance });
		}
	});

	test("drops each invalid display field alone and keeps the valid ones", () => {
		const invalid: Record<keyof DisplaySettings, unknown[]> = {
			mode: ["sometimes", "", 1],
			revealDays: [widgetLimits.revealDays.min - 1, widgetLimits.revealDays.max + 1, 1.5, "30"],
			linkName: ["", "Review", "a_b", "a".repeat(widgetLimits.linkNameLength + 1), 7],
		};
		for (const [field, values] of Object.entries(invalid) as [keyof DisplaySettings, unknown[]][]) {
			for (const value of values) {
				const { [field]: _, ...rest } = display;
				assert.deepEqual(
					parseWidgetSettings({ masking, display: { ...display, [field]: value }, appearance }),
					{ masking, display: rest, appearance },
					`${field}: ${JSON.stringify(value)}`,
				);
			}
		}
	});

	test("keeps a hidden button hidden when the link name is invalid", () => {
		assert.deepEqual(parseWidgetSettings({ display: { mode: "hidden", linkName: "Bad" } }), {
			display: { mode: "hidden" },
		});
	});

	test("accepts each display bound", () => {
		for (const ok of [
			{ revealDays: widgetLimits.revealDays.min },
			{ revealDays: widgetLimits.revealDays.max },
			{ linkName: "a".repeat(widgetLimits.linkNameLength) },
			{ linkName: "0-z" },
		]) {
			assert.deepEqual(parseWidgetSettings({ display: ok }), { display: ok });
		}
	});

	test("drops an appearance that is not an object and keeps masking and display", () => {
		for (const bad of [null, "dark", []]) {
			assert.deepEqual(parseWidgetSettings({ masking, display, appearance: bad }), { masking, display });
		}
	});

	test("drops each invalid appearance field alone and keeps the valid ones", () => {
		const invalid: Record<keyof AppearanceSettings, unknown[]> = {
			position: ["bottom-center", "", 1],
			label: ["a".repeat(widgetLimits.labelLength + 1), 3, null],
			icon: ["<svg></svg>", "https://example.com/icon.svg", "Bug"],
			buttonSize: [widgetLimits.buttonSize.min - 1, widgetLimits.buttonSize.max + 1, 52.5, "52"],
			buttonColor: ["#6825d", "#6825D5AA", "6825D5", "red", "#6825D5;}"],
			accentColor: ["#GGGGGG", "rgb(0,0,0)"],
			theme: ["system", true],
			radius: [widgetLimits.radius.min - 1, widgetLimits.radius.max + 1, 0.5],
		};
		for (const [field, values] of Object.entries(invalid) as [keyof AppearanceSettings, unknown[]][]) {
			for (const value of values) {
				const { [field]: _, ...rest } = appearance;
				assert.deepEqual(
					parseWidgetSettings({ masking, display, appearance: { ...appearance, [field]: value } }),
					{ masking, display, appearance: rest },
					`${field}: ${JSON.stringify(value)}`,
				);
			}
		}
	});

	test("accepts each appearance bound", () => {
		for (const ok of [
			{ label: "" },
			{ label: "😀".repeat(widgetLimits.labelLength) },
			{ buttonSize: widgetLimits.buttonSize.min },
			{ buttonSize: widgetLimits.buttonSize.max },
			{ radius: widgetLimits.radius.max },
		]) {
			assert.deepEqual(parseWidgetSettings({ appearance: ok }), { appearance: ok });
		}
	});
});
