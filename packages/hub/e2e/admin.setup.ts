import { expect, test } from "@playwright/test";
import { ADMIN, ADMIN_STATE, HUB_URL, SETUP_CODE_VARIABLE } from "./hub.js";
import { seedPages, sidewaysOverflow, WIDTHS } from "./pages.js";

test("the first visit sets up the admin with the logged setup code", async ({ page }) => {
	await page.goto("/");
	await expect(page).toHaveURL(/\/setup$/);
	// The setup page is only reachable before the admin exists, so its responsive check is here (responsive.spec.ts).
	for (const width of WIDTHS) {
		await page.setViewportSize({ width, height: 900 });
		expect(await sidewaysOverflow(page), `setup at ${width} px`).toEqual([]);
	}
	await page.getByLabel("Setup code").fill(process.env[SETUP_CODE_VARIABLE] ?? "");
	await page.getByLabel("Name").fill(ADMIN.name);
	await page.getByLabel("E-mail").fill(ADMIN.email);
	await page.getByLabel("Password").fill(ADMIN.password);
	await page.getByRole("button", { name: "Create the admin account" }).click();
	await expect(page).toHaveURL(/\/inbox$/);
	await page.context().storageState({ path: ADMIN_STATE });
});

test("the admin seeds what every page shows, for the layout checks", async ({ browser }) => {
	// The seed's two reports may wait for the public endpoint's rate limit.
	test.setTimeout(150_000);
	const context = await browser.newContext({ baseURL: HUB_URL, storageState: ADMIN_STATE });
	try {
		await seedPages(context);
	} finally {
		await context.close();
	}
});
