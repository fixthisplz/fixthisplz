import { expect, test } from "@playwright/test";
import { startReport } from "./widget.js";

// /?mode=hub sends to FIXTHISPLZ_HUB_ENDPOINT, baked into the page at build time. Set to a hub project's endpoint, this
// test sends a real report to that hub; unset, playwright.config.ts points it at this server's own /api/reports, so the
// wiring is still checked.
const hubEndpoint = process.env.FIXTHISPLZ_HUB_ENDPOINT ?? "";

test("hub mode posts the report to FIXTHISPLZ_HUB_ENDPOINT and shows the number of the 201", async ({ page }) => {
	await page.goto("/?mode=hub&capture=dom");
	const dialog = await startReport(page, page.locator("#buy"));
	await dialog.getByLabel("Description").fill("The Buy now button does nothing.");
	await dialog.getByLabel("Attach a screenshot").check();
	await expect(dialog.locator(".fixthisplz-shot-image")).toBeVisible({ timeout: 20_000 });
	// The preview is the context that is sent. Masking keeps the parameters that are not sensitive readable: the report
	// says which mode the page was in.
	const context = JSON.parse((await dialog.locator(".fixthisplz-context-json").textContent()) ?? "null");
	expect(context.url).toBe(new URL("/?mode=hub&capture=dom", page.url()).href);

	const [request] = await Promise.all([
		page.waitForRequest((r) => r.url() === hubEndpoint && r.method() === "POST"),
		dialog.getByRole("button", { name: "Submit" }).click(),
	]);
	await expect(dialog.getByText(/^Report #\d+ sent\.$/)).toBeVisible();
	expect((await request.response())?.status()).toBe(201);
});
