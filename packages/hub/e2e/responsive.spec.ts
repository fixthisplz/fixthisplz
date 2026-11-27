import { expect, test } from "@playwright/test";
import { ADMIN_STATE, HUB_URL } from "./hub.js";
import { dashboardPages, type HubSeed, seedHub, sidewaysOverflow, WIDTHS } from "./pages.js";

let seed: HubSeed;

// Each worker seeds its own project: the tests only read what it creates.
test.beforeAll(async ({ browser }) => {
	// The seed's reports may wait for the public endpoint's rate limit, shared by every worker.
	test.setTimeout(150_000);
	const admin = await browser.newContext({
		baseURL: HUB_URL,
		storageState: ADMIN_STATE,
		viewport: { width: 1280, height: 720 },
	});
	try {
		// A real screenshot, so the report pane lays out a picture of a page as it does in use.
		const shooter = await admin.newPage();
		await shooter.setContent('<body style="margin:0;background:linear-gradient(135deg,#f5d0a9,#7aa9d6)">');
		seed = await seedHub(admin.request, await shooter.screenshot({ type: "jpeg" }));
	} finally {
		await admin.close();
	}
});

// One test per page and width, so a failure names both. The seed exists once beforeAll ran, so the list is built
// from placeholder ids and each test looks its page up by name.
const names = dashboardPages({
	projectId: 0,
	reportId: 0,
	webhookId: 0,
	anonymisedReportId: 0,
	invitationPath: "",
}).map(({ name }) => name);

for (const name of names) {
	for (const width of WIDTHS) {
		test(`${name} at ${width} px fits its width`, async ({ browser }) => {
			const target = dashboardPages(seed).find((candidate) => candidate.name === name);
			if (!target) throw new Error(`no page ${name}`);
			const context = await browser.newContext({
				baseURL: HUB_URL,
				viewport: { width, height: 900 },
				storageState: target.signedOut ? { cookies: [], origins: [] } : ADMIN_STATE,
			});
			try {
				const page = await context.newPage();
				await page.goto(target.path);
				await expect(page.locator("h1").first()).toBeVisible();
				await target.open?.(page);
				expect(await sidewaysOverflow(page)).toEqual([]);
			} finally {
				await context.close();
			}
		});
	}
}
