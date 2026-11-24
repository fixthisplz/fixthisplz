import { expect, test } from "@playwright/test";
import { MIN_DESCRIPTION, validateContext } from "../endpoint.js";
import { startReport } from "./widget.js";

// /?mode=endpoint sends to the protocol v1 endpoint of endpoint.js (/api/reports on the preview server).

test("endpoint mode posts the protocol v1 multipart fields and shows the number of the 201", async ({ page }) => {
	await page.goto("/?mode=endpoint&capture=dom");
	const dialog = await startReport(page, page.locator("#buy"));
	await dialog.getByLabel("Description").fill("The Buy now button does nothing.");
	await dialog.getByLabel("Attach a screenshot").check();
	await expect(dialog.locator(".fixthisplz-shot-image")).toBeVisible({ timeout: 20_000 });

	const [request] = await Promise.all([
		page.waitForRequest((r) => r.url().endsWith("/api/reports") && r.method() === "POST"),
		dialog.getByRole("button", { name: "Submit" }).click(),
	]);
	await expect(dialog.getByText(/^Report #\d+ sent\.$/)).toBeVisible();
	const response = await request.response();
	if (!response) throw new Error("the request got no response");
	expect(response.status()).toBe(201);
	const { id } = await response.json();

	// What the endpoint read from the multipart body.
	const stored = await (await page.request.get(`/api/reports/${id}`)).json();
	expect(stored).toMatchObject({
		fields: ["context", "description", "screenshot", "website"],
		description: "The Buy now button does nothing.",
		reporterEmail: null,
		screenshot: { name: "capture.jpg", type: "image/jpeg" },
	});
	expect(stored.screenshot.size).toBeGreaterThan(0);
	expect(validateContext(stored.context), JSON.stringify(validateContext.errors)).toBe(true);
	expect(stored.context.element).toMatchObject({ tag: "button" });
});

test("endpoint mode shows the message of a 422, keeps the text, and drops the message once the text changes", async ({
	page,
}) => {
	await page.goto("/?mode=endpoint");
	const dialog = await startReport(page);
	const description = dialog.getByLabel("Description");
	await description.fill("x".repeat(MIN_DESCRIPTION - 1));
	await dialog.getByRole("button", { name: "Submit" }).click();
	const alert = dialog.getByRole("alert");
	await expect(alert).toHaveText(`Please describe the problem in at least ${MIN_DESCRIPTION} characters.`);
	await expect(description).toHaveValue("x".repeat(MIN_DESCRIPTION - 1));
	// The visitor fixes this refusal in the form: no files to download.
	await expect(dialog.getByRole("button", { name: "Download .md" })).toBeHidden();

	await description.fill("Now it is long enough.");
	await expect(alert).toBeHidden();
	await dialog.getByRole("button", { name: "Submit" }).click();
	await expect(dialog.getByText(/^Report #\d+ sent\.$/)).toBeVisible();
});
