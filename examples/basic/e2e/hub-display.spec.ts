import { expect, type Page, test } from "@playwright/test";
import { pickerBar, reportButton, reportDialog } from "./widget.js";

// The hub's display and appearance settings (spec 2026-12-09 §3 to §5), on the page in hub mode. The hub's answer is
// faked at the settings URL the page derives from its endpoint (this server's /api/reports → /api/widget-settings).

/** Answers the settings URL with body; returns the number of requests it got. */
async function hubAnswers(page: Page, body: unknown): Promise<() => number> {
	let requests = 0;
	await page.route("**/api/widget-settings", (route) => {
		requests += 1;
		return route.fulfill({ json: body });
	});
	return () => requests;
}

const hubPage = (baseURL: string | undefined, suffix = "") =>
	`/?mode=hub&capture=dom&endpoint=${encodeURIComponent(`${baseURL}/api/reports`)}${suffix}`;

test("hidden: no button, but the review link opens a report and is not in the address the report sends", async ({
	page,
	baseURL,
}) => {
	const requests = await hubAnswers(page, { display: { mode: "hidden" } });
	await page.goto(hubPage(baseURL, "&fixthisplz"));
	await expect(pickerBar(page)).toBeVisible();
	expect(new URL(page.url()).searchParams.has("fixthisplz")).toBe(false);
	await page.getByRole("button", { name: "Whole page" }).click();
	const context = JSON.parse((await reportDialog(page).locator(".fixthisplz-context-json").textContent()) ?? "null");
	const sentFrom = new URL(context.url);
	expect(sentFrom.searchParams.has("fixthisplz")).toBe(false);
	expect(sentFrom.searchParams.get("mode")).toBe("hub");
	await expect(reportButton(page)).toHaveCount(0);
	expect(requests(), "one settings request per page: the reporter reused the answer").toBe(1);
});

test("reveal: the review link shows the button in this browser, still there after a reload", async ({
	page,
	baseURL,
}) => {
	await hubAnswers(page, { display: { mode: "reveal" } });
	await page.goto(hubPage(baseURL));
	await expect(page.locator("fixthisplz-widget")).toHaveCount(1);
	await expect(reportButton(page)).toHaveCount(0);

	await page.goto(hubPage(baseURL, "#fixthisplz"));
	await expect(pickerBar(page)).toBeVisible();
	expect(new URL(page.url()).hash).toBe("");
	await page.keyboard.press("Escape");
	await expect(reportButton(page)).toBeVisible();

	await page.reload();
	await expect(reportButton(page)).toBeVisible();
});

test("the hub's appearance styles the button and the dialog; the page's own CSS on the widget still wins", async ({
	page,
	baseURL,
}) => {
	await hubAnswers(page, {
		appearance: { position: "top-left", icon: "bug", buttonColor: "#FFE14D", theme: "dark", radius: 0 },
	});
	await page.goto(hubPage(baseURL));
	const button = reportButton(page);
	await expect(button).toBeVisible();
	await expect(button).toHaveAttribute("data-position", "top-left");
	await expect(button).toHaveCSS("background-color", "rgb(255, 225, 77)");
	await expect(button).toHaveCSS("color", "rgb(0, 0, 0)"); // black reads best on yellow
	await expect(button.locator("svg")).toHaveAttribute("viewBox", "0 0 24 24");

	await page.evaluate(() =>
		document.querySelector<HTMLElement>("fixthisplz-widget")?.style.setProperty("--ftp-button-bg", "#0a7d33"),
	);
	await expect(button).toHaveCSS("background-color", "rgb(10, 125, 51)");

	// The test browser is in light mode (playwright.config.ts): the dark palette is the hub's theme.
	await button.click();
	await expect(pickerBar(page)).toHaveCSS("background-color", "rgb(27, 21, 48)");
	await expect(pickerBar(page)).toHaveCSS("border-top-left-radius", "0px");
});
