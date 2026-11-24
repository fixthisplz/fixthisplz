import { expect, test } from "@playwright/test";
import { validateContext } from "../endpoint.js";
import { focusInDialog, pickerBar, reportButton, reportDialog, startReport } from "./widget.js";

/** What the example page shows once onSubmit got a report. */
async function received(page: import("@playwright/test").Page) {
	await expect(page.locator("#received")).toBeVisible();
	const context = JSON.parse((await page.locator("#received-context").textContent()) ?? "null");
	expect(validateContext(context), JSON.stringify(validateContext.errors)).toBe(true);
	return context;
}

test("pick an element, take a DOM capture, annotate it and send: onSubmit gets a valid report with a JPEG", async ({
	page,
}) => {
	await page.goto("/?capture=dom");
	const dialog = await startReport(page, page.getByRole("heading", { name: "Pricing" }));
	await expect(dialog.locator(".fixthisplz-element-summary")).toHaveText("heading – Pricing");

	await dialog.getByLabel("Description").fill("The price is wrong: it should be €10.");
	await dialog.getByLabel("Attach a screenshot").check();
	const preview = dialog.locator(".fixthisplz-shot-image");
	await expect(preview).toBeVisible({ timeout: 20_000 });
	const original = await preview.getAttribute("src");

	await dialog.getByRole("button", { name: "Annotate" }).click();
	const editor = page.getByRole("dialog", { name: "Annotate" });
	const canvas = editor.locator("canvas");
	await expect(canvas).toBeVisible();
	const box = await canvas.boundingBox();
	if (!box) throw new Error("the editor canvas has no box");
	// The rectangle tool is the default one: one drag draws a rectangle.
	await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 8 });
	await page.mouse.up();
	await editor.getByRole("button", { name: "Apply" }).click();
	await expect(editor).toBeHidden();
	await expect(preview).toBeVisible();
	expect(await preview.getAttribute("src"), "the annotated image replaced the original").not.toBe(original);

	await dialog.getByRole("button", { name: "Submit" }).click();
	await expect(dialog.getByText("Report #1 sent.")).toBeVisible();

	const context = await received(page);
	expect(context.capture).toEqual({ method: "dom", masked: false });
	expect(context.element).toMatchObject({ tag: "h2", role: "heading", text: "Pricing" });
	expect(context.metadata).toEqual({ example: "basic" });
	await expect(page.locator("#received-description")).toHaveText("The price is wrong: it should be €10.");
	await expect(page.locator("#received-screenshot")).toHaveText(/^image\/jpeg, \d+ bytes$/);
	const image = page.locator("#received-image");
	await expect(image).toBeVisible();
	expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});

// Chromium shares this tab through the flags of playwright.config.ts; Firefox shares the screen of the display server
// (on Linux CI, Xvfb's, where the headless browser is not drawn): the same code path, on other pixels.
test("real capture: getDisplayMedia() without the browser's prompt", async ({ page, browserName }) => {
	await page.goto("/");
	if (browserName === "chromium") {
		// Headless Chromium sends a captured frame only when the page repaints (headed Chrome sends one on request, as
		// the widget asks): something on the page must move for the widget to get a frame after hiding its UI.
		await page.addStyleTag({
			content: "@keyframes ftp-e2e { to { rotate: 360deg; } } h1 { animation: ftp-e2e 1s infinite; }",
		});
	}
	const dialog = await startReport(page);
	await dialog.getByLabel("Description").fill("The whole page looks off.");
	await dialog.getByLabel("Attach a screenshot").check();
	await expect(dialog.locator(".fixthisplz-shot-image")).toBeVisible({ timeout: 20_000 });
	await dialog.getByRole("button", { name: "Submit" }).click();
	await expect(dialog.getByText("Report #1 sent.")).toBeVisible();
	const context = await received(page);
	expect(context.capture).toEqual({ method: "tab", masked: false });
	expect(context.element).toBeNull();
});

test("keyboard: Escape ends the picker, Tab stays in the dialog, Escape closes it, the button gets the focus back", async ({
	page,
}) => {
	await page.goto("/");
	const button = reportButton(page);
	await button.focus();
	await page.keyboard.press("Enter");
	await expect(pickerBar(page)).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(pickerBar(page)).toBeHidden();
	await expect(button).toBeFocused();

	await page.keyboard.press("Enter");
	await page.keyboard.press("Tab"); // Select is disabled until something is highlighted: Whole page comes first
	await expect(page.getByRole("button", { name: "Whole page" })).toBeFocused();
	await page.keyboard.press("Enter");
	const dialog = reportDialog(page);
	await expect(dialog.getByLabel("Description")).toBeFocused();

	for (const key of ["Tab", "Shift+Tab"]) {
		for (let i = 0; i < 20; i += 1) {
			await page.keyboard.press(key);
			expect(await focusInDialog(page), `${key} #${i + 1} stays in the dialog`).toBe(true);
		}
	}

	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	await expect(button).toBeFocused();
});

test("destroy() removes the widget, an open dialog included, and restores console, fetch and XMLHttpRequest", async ({
	page,
}) => {
	await page.addInitScript(() => {
		const originals = {
			fetch: window.fetch,
			error: console.error,
			warn: console.warn,
			open: XMLHttpRequest.prototype.open,
			send: XMLHttpRequest.prototype.send,
		};
		Object.assign(window, { pageOriginals: originals });
	});
	await page.goto("/");
	await startReport(page);

	const patched = () =>
		page.evaluate(() => {
			const originals = (window as unknown as { pageOriginals: Record<string, unknown> }).pageOriginals;
			const current: Record<string, unknown> = {
				fetch: window.fetch,
				error: console.error,
				warn: console.warn,
				open: XMLHttpRequest.prototype.open,
				send: XMLHttpRequest.prototype.send,
			};
			return Object.keys(originals).filter((name) => current[name] !== originals[name]);
		});
	expect(await patched()).toEqual(["fetch", "error", "warn", "open", "send"]);

	await page.evaluate(() => (window as unknown as { FixThisPlz: { destroy(): void } }).FixThisPlz.destroy());
	await expect(page.locator("fixthisplz-widget")).toHaveCount(0);
	expect(await patched()).toEqual([]);
	await expect(reportDialog(page)).toHaveCount(0);
});
