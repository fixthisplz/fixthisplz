import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { messages } from "../src/ui/messages.js";
import { HUB_URL } from "./hub.js";
import { SITE } from "./pages.js";

const text = messages.projects;

// Spec 2026-12-09 §8: the Widget topic's Appearance and display, saved as it changes, with its preview.
test("changing the mode and a colour saves them, updates the preview and keeps the section accessible", async ({
	page,
	browserName,
}) => {
	const me = (await (await page.request.get(`${HUB_URL}/api/v1/me`)).json()) as { csrfToken: string };
	const headers = { Origin: HUB_URL, "X-CSRF-Token": me.csrfToken };
	const project = (await (
		await page.request.post("/api/v1/projects", { headers, data: { name: `Display ${browserName} ${Date.now()}` } })
	).json()) as { id: number };
	await page.request.post(`/api/v1/projects/${project.id}/origins`, { headers, data: { origin: SITE } });

	await page.goto(`/projects/${project.id}/widget`);
	const section = page.getByRole("region", { name: text.displayHeading });
	const preview = section.getByRole("figure", { name: text.preview });
	await expect(section.getByRole("listitem").filter({ hasText: `${SITE}/?fixthisplz` })).toBeVisible();

	await section.getByRole("radio", { name: new RegExp(`^${text.modes.reveal.label}`) }).check();
	await expect(section.getByRole("spinbutton", { name: text.widgetFields.revealDays })).toBeVisible();
	const code = section.getByLabel(text.widgetFields.buttonColor, { exact: true });
	await code.fill("#ffee00");
	await code.press("Enter");

	await expect(code).toHaveValue("#FFEE00");
	await expect(preview.locator(".preview-button")).toHaveCSS("background-color", "rgb(255, 238, 0)");
	// A light button gets a black icon.
	await expect(preview.locator(".preview-button")).toHaveCSS("color", "rgb(0, 0, 0)");
	await expect(section.getByText(text.saved)).toBeVisible();

	// Saved: read again after a reload.
	await page.reload();
	await expect(page.getByRole("radio", { name: new RegExp(`^${text.modes.reveal.label}`) })).toBeChecked();
	await expect(page.getByLabel(text.widgetFields.buttonColor, { exact: true })).toHaveValue("#FFEE00");

	// axe runs in Chromium, as the layout checks do (playwright.config.ts).
	if (browserName !== "chromium") return;
	const { violations } = await new AxeBuilder({ page })
		.include("section")
		.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
		.analyze();
	expect(violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target.join(" ")) }))).toEqual([]);
});
