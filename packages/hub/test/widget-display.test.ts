import { DEFAULT_APPEARANCE, DEFAULT_DISPLAY, widgetLimits } from "@fixthisplz/schema";
import { describe, expect, it } from "vitest";
import {
	changedWidgetDisplayFields,
	effectiveWidgetDisplay,
	mergeWidgetDisplay,
	publicWidgetDisplay,
	widgetDisplayPatchSchema,
} from "../src/shared/widget-display.js";

describe("widgetDisplayPatchSchema", () => {
	it("accepts every field at its bounds, colours uppercased and the label trimmed", () => {
		const patch = {
			display: { mode: "reveal", revealDays: widgetLimits.revealDays.max, linkName: "test-0" },
			appearance: {
				position: "top-left",
				label: "  Report  ",
				icon: "bug",
				buttonSize: widgetLimits.buttonSize.min,
				buttonColor: "#ffe066",
				accentColor: "#0a0a0a",
				theme: "dark",
				radius: widgetLimits.radius.max,
			},
		};

		expect(widgetDisplayPatchSchema.parse(patch)).toEqual({
			display: patch.display,
			appearance: { ...patch.appearance, label: "Report", buttonColor: "#FFE066", accentColor: "#0A0A0A" },
		});
	});

	it("accepts null for a field returning to its default, and a label of the longest length in code points", () => {
		const label = "🐞".repeat(widgetLimits.labelLength);

		expect(widgetDisplayPatchSchema.parse({ display: { mode: null }, appearance: { label } })).toEqual({
			display: { mode: null },
			appearance: { label },
		});
	});

	it.each([
		[{ display: { mode: "sometimes" } }, "display.mode"],
		[{ display: { revealDays: widgetLimits.revealDays.min - 1 } }, "display.revealDays"],
		[{ display: { revealDays: widgetLimits.revealDays.max + 1 } }, "display.revealDays"],
		[{ display: { revealDays: 1.5 } }, "display.revealDays"],
		[{ display: { linkName: "Review" } }, "display.linkName"],
		[{ display: { linkName: "" } }, "display.linkName"],
		[{ display: { linkName: "x".repeat(widgetLimits.linkNameLength + 1) } }, "display.linkName"],
		[{ appearance: { position: "center" } }, "appearance.position"],
		[{ appearance: { label: "x".repeat(widgetLimits.labelLength + 1) } }, "appearance.label"],
		[{ appearance: { icon: "<svg/>" } }, "appearance.icon"],
		[{ appearance: { buttonSize: widgetLimits.buttonSize.max + 1 } }, "appearance.buttonSize"],
		[{ appearance: { buttonColor: "red" } }, "appearance.buttonColor"],
		[{ appearance: { accentColor: "#abc" } }, "appearance.accentColor"],
		[{ appearance: { accentColor: "#6825D5; x: y" } }, "appearance.accentColor"],
		[{ appearance: { theme: "blue" } }, "appearance.theme"],
		[{ appearance: { radius: widgetLimits.radius.min - 1 } }, "appearance.radius"],
	])("refuses %j, naming %s", (patch, field) => {
		const result = widgetDisplayPatchSchema.safeParse(patch);

		expect(result.success).toBe(false);
		expect(result.error?.issues.map((issue) => issue.path.join("."))).toEqual([field]);
	});
});

describe("mergeWidgetDisplay", () => {
	it("keeps the stored fields, sets the given ones and removes the null ones", () => {
		const stored = { display: { mode: "hidden" as const }, appearance: { radius: 0, icon: "bug" as const } };

		expect(mergeWidgetDisplay(stored, { display: { revealDays: 7 }, appearance: { radius: null } })).toEqual({
			display: { mode: "hidden", revealDays: 7 },
			appearance: { icon: "bug" },
		});
	});

	it("is null once every field is back to its default, so the column holds NULL", () => {
		expect(mergeWidgetDisplay({ display: { mode: "hidden" } }, { display: { mode: null } })).toBeNull();
		expect(mergeWidgetDisplay(null, { appearance: { label: null } })).toBeNull();
	});
});

describe("changedWidgetDisplayFields", () => {
	it("lists the fields set, changed or removed, by name", () => {
		expect(
			changedWidgetDisplayFields(
				{ display: { mode: "hidden" }, appearance: { radius: 0, icon: "bug" } },
				{ display: { mode: "reveal" }, appearance: { icon: "bug", theme: "dark" } },
			),
		).toEqual(["mode", "radius", "theme"]);
		expect(changedWidgetDisplayFields(null, { display: { mode: "always" } })).toEqual(["mode"]);
		expect(changedWidgetDisplayFields({ appearance: { radius: 0 } }, { appearance: { radius: 0 } })).toEqual([]);
	});
});

describe("effectiveWidgetDisplay", () => {
	it("is every default without stored values", () => {
		expect(effectiveWidgetDisplay(null)).toEqual({ display: DEFAULT_DISPLAY, appearance: DEFAULT_APPEARANCE });
	});

	it("puts the stored values over the defaults", () => {
		expect(effectiveWidgetDisplay({ appearance: { radius: 0 } })).toEqual({
			display: DEFAULT_DISPLAY,
			appearance: { ...DEFAULT_APPEARANCE, radius: 0 },
		});
	});
});

describe("publicWidgetDisplay", () => {
	it("is empty without stored values", () => {
		expect(publicWidgetDisplay(null)).toEqual({});
	});

	it("keeps only the values that differ from the defaults, and leaves out an empty part", () => {
		const stored = {
			display: { mode: DEFAULT_DISPLAY.mode },
			appearance: { radius: 0, theme: DEFAULT_APPEARANCE.theme },
		};

		expect(publicWidgetDisplay(stored)).toEqual({ appearance: { radius: 0 } });
	});
});
