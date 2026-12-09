// @vitest-environment happy-dom
import { BUTTON_ICONS } from "@fixthisplz/schema";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WidgetIcon } from "../../src/ui/WidgetIcon.js";
import { WIDGET_PALETTES } from "../../src/ui/widget-palettes.js";

afterEach(cleanup);

describe("the widget's palettes and icons, read from the widget's own files", () => {
	it("finds every colour of the light and dark dialogs in reporter.css", () => {
		expect(WIDGET_PALETTES).toEqual({
			light: {
				bg: "#fff",
				fg: "#21153e",
				muted: "#5b5270",
				border: "#8a82a0",
				accent: "#6825d5",
				"accent-fg": "#fff",
				danger: "#c8282b",
				surface: "#f2eeff",
			},
			dark: {
				bg: "#1b1530",
				fg: "#f2eeff",
				muted: "#c4bcd9",
				border: "#8a82a0",
				accent: "#b696ff",
				"accent-fg": "#1b1530",
				danger: "#ff6565",
				surface: "#2a2245",
			},
		});
	});

	it.each(BUTTON_ICONS)("draws the %s icon from its path data, hidden from assistive technology", (name) => {
		const { container } = render(<WidgetIcon name={name} />);

		const svg = container.querySelector("svg");
		expect(svg?.getAttribute("aria-hidden")).toBe("true");
		expect(svg?.querySelectorAll("path").length).toBeGreaterThan(1);
	});
});
