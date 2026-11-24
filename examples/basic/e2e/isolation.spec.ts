import { expect, test } from "@playwright/test";
import { reportButton, startReport } from "./widget.js";

// hostile.css sets fonts, colours, letter spacing, upper case, box sizing, borders and backgrounds on every element
// with !important, and hides [role=dialog], svg and img. None of it may reach the widget's shadow root.

const BRAND = "rgb(104, 37, 213)"; // #6825D5
const INK = "rgb(33, 21, 62)"; // #21153E

const styleOf = (locator: import("@playwright/test").Locator, properties: string[]) =>
	locator.evaluate(
		(element, names) =>
			Object.fromEntries(names.map((name) => [name, getComputedStyle(element).getPropertyValue(name)])),
		properties,
	);

test("the page's hostile stylesheet does reach its own elements", async ({ page }) => {
	await page.goto("/");
	const pageButton = await styleOf(page.locator("#buy"), ["font-family", "text-transform", "border-top-style"]);
	expect(pageButton).toEqual({
		"font-family": expect.stringContaining("Comic Sans MS"),
		"text-transform": "uppercase",
		"border-top-style": "double",
	});
});

test("the floating button keeps its own styles", async ({ page }) => {
	await page.goto("/");
	const button = reportButton(page);
	await expect(button).toBeVisible();
	expect(
		await styleOf(button, [
			"background-color",
			"color",
			"width",
			"height",
			"border-top-width",
			"border-top-left-radius",
			"padding-top",
			"box-sizing",
			"position",
			"cursor",
		]),
	).toEqual({
		"background-color": BRAND,
		color: "rgb(255, 255, 255)",
		width: "52px",
		height: "52px",
		"border-top-width": "0px",
		"border-top-left-radius": "50%",
		"padding-top": "0px",
		"box-sizing": "border-box",
		position: "fixed",
		cursor: "pointer",
	});
	await expect(button.locator("svg")).toBeVisible();
});

test("the dialog and its fields keep their own styles", async ({ page }) => {
	await page.goto("/");
	const dialog = await startReport(page);
	expect(await styleOf(dialog, ["background-color", "color", "display", "box-sizing", "text-align"])).toEqual({
		"background-color": "rgb(255, 255, 255)",
		color: INK,
		display: "flex",
		"box-sizing": "border-box",
		"text-align": "start",
	});
	const description = dialog.getByLabel("Description");
	const field = await styleOf(description, [
		"font-family",
		"font-size",
		"letter-spacing",
		"text-transform",
		"line-height",
		"color",
		"background-color",
		"border-top-style",
		"border-top-width",
	]);
	expect(field["font-family"]).toMatch(/^system-ui/);
	expect(field).toMatchObject({
		"font-size": "15px",
		"letter-spacing": "normal",
		"text-transform": "none",
		"line-height": "22.5px",
		color: INK,
		"background-color": "rgb(255, 255, 255)",
		"border-top-style": "solid",
		"border-top-width": "1px",
	});
	const submit = dialog.getByRole("button", { name: "Submit" });
	expect(await styleOf(submit, ["background-color", "color", "text-transform", "width"])).toMatchObject({
		"background-color": BRAND,
		color: "rgb(255, 255, 255)",
		"text-transform": "none",
	});
	expect((await styleOf(submit, ["width"])).width).not.toBe("280px");
});
