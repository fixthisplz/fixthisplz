import { expect, test } from "@playwright/test";
import { startReport } from "./widget.js";

// /?mode=hub&endpoint=… sends to the endpoint in the page's address, and reads the masking setting from the settings
// URL beside it. Here the endpoint is this server's own /api/reports, so the wiring is checked without a hub; the
// hub's end-to-end journey (packages/hub/e2e/journey.spec.ts) points it at a real hub project.
test("hub mode posts the report to the endpoint of the page's address and shows the number of the 201", async ({
	page,
	baseURL,
}) => {
	const endpoint = `${baseURL}/api/reports`;
	const path = `/?mode=hub&capture=dom&endpoint=${encodeURIComponent(endpoint)}`;
	const settings = page.waitForRequest(`${baseURL}/api/widget-settings`);
	await page.goto(path);
	const dialog = await startReport(page, page.locator("#buy"));
	await settings;
	await dialog.getByLabel("Description").fill("The Buy now button does nothing.");
	await dialog.getByLabel("Attach a screenshot").check();
	await expect(dialog.locator(".fixthisplz-shot-image")).toBeVisible({ timeout: 20_000 });
	// The preview is the context that is sent. Masking keeps the parameters that are not sensitive readable: the report
	// says which mode the page was in and where it sent.
	const context = JSON.parse((await dialog.locator(".fixthisplz-context-json").textContent()) ?? "null");
	const sentFrom = new URL(context.url);
	expect(sentFrom.searchParams.get("mode")).toBe("hub");
	expect(sentFrom.searchParams.get("endpoint")).toBe(endpoint);

	const [request] = await Promise.all([
		page.waitForRequest((r) => r.url() === endpoint && r.method() === "POST"),
		dialog.getByRole("button", { name: "Submit" }).click(),
	]);
	await expect(dialog.getByText(/^Report #\d+ sent\.$/)).toBeVisible();
	expect((await request.response())?.status()).toBe(201);
});

test("hub mode without an endpoint in the address says so", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.goto("/?mode=hub");
	await expect.poll(() => errors).toEqual([expect.stringContaining("?mode=hub&endpoint=")]);
});
