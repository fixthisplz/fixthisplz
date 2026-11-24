/* Helpers for driving the widget. Playwright's locators pierce open shadow roots, so the widget's UI is reached with
 * plain selectors; the focus inside the shadow root is read with focusInDialog(). */

import { expect, type Locator, type Page } from "@playwright/test";

export const reportButton = (page: Page): Locator => page.locator("#fixthisplz-button");
export const pickerBar = (page: Page): Locator => page.locator(".fixthisplz-inspect-bar");
/** The report dialog's panel (its accessible name changes to "Report sent" after sending). */
export const reportDialog = (page: Page): Locator => page.locator('[part="dialog"]');

/** Opens the widget with its button and picks target, or the whole page. Resolves once the dialog is shown. */
export async function startReport(page: Page, target?: Locator): Promise<Locator> {
	await reportButton(page).click();
	await expect(pickerBar(page)).toBeVisible();
	if (target) {
		await target.hover();
		await target.click();
	} else {
		await page.getByRole("button", { name: "Whole page" }).click();
	}
	const dialog = reportDialog(page);
	await expect(dialog).toBeVisible();
	return dialog;
}

/** Whether the focus is on an element of the report dialog, inside the widget's shadow root. */
export const focusInDialog = (page: Page): Promise<boolean> =>
	page.evaluate(() =>
		Boolean(document.querySelector("fixthisplz-widget")?.shadowRoot?.activeElement?.closest('[part="dialog"]')),
	);
