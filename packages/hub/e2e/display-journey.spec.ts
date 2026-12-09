import { type Browser, expect, type Page, test } from "@playwright/test";
import { pickerBar, reportButton } from "../../../examples/basic/e2e/widget.js";
import type { Project } from "../src/shared/projects.js";
import { messages } from "../src/ui/messages.js";
import { EXAMPLE_URL, HUB_URL } from "./hub.js";

const text = messages.projects;
/** A display mode's radio button, whose name also holds its hint. */
const modeName = (mode: "hidden" | "reveal") => new RegExp(`^${text.modes[mode].label}`);

/** Runs action, which changes one setting of the section, and waits until the hub has saved it. */
async function saving(page: Page, action: () => Promise<void>): Promise<void> {
	const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.ok());
	await action();
	await saved;
}

/**
 * A visitor's browser on the example page in hub mode, after the widget has read the project's settings. Each visitor
 * gets a new context, so an empty cache: the settings answer is cached a minute (`max-age=60`).
 */
async function visitor(browser: Browser, site: string) {
	const context = await browser.newContext({ colorScheme: "light" });
	const page = await context.newPage();
	const settingsRead = page.waitForResponse((response) => response.url().endsWith("/widget-settings"));
	await page.goto(site);
	expect((await settingsRead).ok()).toBe(true);
	return { page, close: () => context.close() };
}

// Spec 2026-12-09 §9: the display and appearance chosen in the dashboard reach a site whose snippet sets settingsUrl.
test("the dashboard's display mode and appearance reach the site: hidden, the review link, then reveal", async ({
	page,
	browser,
	browserName,
}) => {
	test.setTimeout(90_000);
	// Setup through the API: a project allowing the example page (the dashboard's part is in widget-display.spec.ts).
	const me = (await (await page.request.get(`${HUB_URL}/api/v1/me`)).json()) as { csrfToken: string };
	const headers = { Origin: HUB_URL, "X-CSRF-Token": me.csrfToken };
	const project = (await (
		await page.request.post("/api/v1/projects", {
			headers,
			data: { name: `Display journey ${browserName} ${Date.now()}` },
		})
	).json()) as Project;
	await page.request.post(`/api/v1/projects/${project.id}/origins`, { headers, data: { origin: EXAMPLE_URL } });
	const site = `${EXAMPLE_URL}/?mode=hub&capture=dom&endpoint=${encodeURIComponent(project.key?.endpoint ?? "")}`;

	// The admin hides the button; the section gives the site's review link.
	await page.goto(`/projects/${project.id}/widget`);
	const section = page.getByRole("region", { name: text.displayHeading });
	await expect(section.getByRole("list", { name: text.reviewLinks })).toContainText(`${EXAMPLE_URL}/?fixthisplz`);
	await saving(page, () => section.getByRole("radio", { name: modeName("hidden") }).check());

	// Hidden: no button, but the review link opens a report and leaves the address.
	const first = await visitor(browser, site);
	await expect(reportButton(first.page)).toHaveCount(0);
	await first.page.goto(`${site}&fixthisplz`);
	await expect(pickerBar(first.page)).toBeVisible();
	expect(new URL(first.page.url()).searchParams.has("fixthisplz")).toBe(false);
	await first.page.keyboard.press("Escape");
	await expect(pickerBar(first.page)).toHaveCount(0);
	await expect(reportButton(first.page)).toHaveCount(0);
	await first.close();

	// The admin switches to reveal, with the bug icon on a yellow button.
	await saving(page, () => section.getByRole("radio", { name: modeName("reveal") }).check());
	await saving(page, () => section.getByRole("radio", { name: text.icons.bug, exact: true }).check());
	const color = section.getByLabel(text.widgetFields.buttonColor, { exact: true });
	await color.fill("#ffe14d");
	await saving(page, () => color.press("Enter"));

	// Reveal: no button until the review link, then the button in the hub's look, still there after a reload.
	const second = await visitor(browser, site);
	await expect(reportButton(second.page)).toHaveCount(0);
	await second.page.goto(`${site}#fixthisplz`);
	await expect(pickerBar(second.page)).toBeVisible();
	expect(new URL(second.page.url()).hash).toBe("");
	await second.page.keyboard.press("Escape");
	const button = reportButton(second.page);
	await expect(button).toBeVisible();
	await expect(button).toHaveCSS("background-color", "rgb(255, 225, 77)");
	await expect(button.locator("svg")).toHaveAttribute("viewBox", "0 0 24 24"); // the bug, not the default icon
	await second.page.reload();
	await expect(button).toBeVisible();
	await second.close();
});
