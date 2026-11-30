import { type APIRequestContext, expect, test } from "@playwright/test";
import { messages } from "../src/ui/messages.js";
import { ADMIN_STATE, HUB_URL } from "./hub.js";
import { SITE, sendReport } from "./pages.js";

/** A project allowing `SITE`, with one report sent from it; made as the admin of `request`. */
async function projectWithReport(request: APIRequestContext, headers: Record<string, string>, name: string) {
	const project = (await (await request.post("/api/v1/projects", { headers, data: { name } })).json()) as {
		id: number;
		key: { publicKey: string };
	};
	expect((await request.post(`/api/v1/projects/${project.id}/origins`, { headers, data: { origin: SITE } })).ok()).toBe(
		true,
	);
	const report = await sendReport(request, project.key.publicKey, { description: `A report of ${name}.` });
	return { id: project.id, name, reportId: report.id };
}

// Spec §13: a member given chosen projects sees those only, in the dashboard and in the API.
test("a member invited to one chosen project sees only that project and its reports", async ({
	browser,
	browserName,
}) => {
	const unique = `${browserName}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
	const admin = await browser.newContext({ baseURL: HUB_URL, storageState: ADMIN_STATE });
	const me = (await (await admin.request.get("/api/v1/me")).json()) as { csrfToken: string };
	const headers = { Origin: HUB_URL, "X-CSRF-Token": me.csrfToken };
	const a = await projectWithReport(admin.request, headers, `Chosen A ${unique}`);
	const b = await projectWithReport(admin.request, headers, `Other B ${unique}`);
	const invited = await admin.request.post("/api/v1/invitations", {
		headers,
		data: {
			email: `member.${unique}@example.com`,
			role: "member",
			access: {
				scope: "projects",
				projects: [{ projectId: a.id, rights: { reports: "write", settings: "none", notifications: "none" } }],
			},
		},
	});
	expect(invited.ok(), await invited.text()).toBe(true);
	const { link } = (await invited.json()) as { link: string };
	await admin.close();

	// The invitation accepted in a browser of their own.
	const context = await browser.newContext({ baseURL: HUB_URL, storageState: { cookies: [], origins: [] } });
	try {
		const page = await context.newPage();
		await page.goto(new URL(link).pathname);
		await page.getByLabel(messages.fields.name, { exact: true }).fill("Mia Member");
		await page.getByLabel(new RegExp(`^${messages.fields.password}`)).fill("a member's long enough password");
		await page.getByRole("button", { name: messages.invitation.submit }).click();
		await expect(page.getByRole("heading", { name: messages.inbox.title, level: 1 })).toBeVisible();

		// Project A and its report, never B's.
		await page.goto("/reports");
		await expect(page.getByText(`A report of ${a.name}.`)).toBeVisible();
		await expect(page.getByText(`A report of ${b.name}.`)).toHaveCount(0);
		await page.goto("/projects");
		await expect(page.getByRole("link", { name: a.name })).toBeVisible();
		await expect(page.getByText(b.name)).toHaveCount(0);

		// B's report: the page says it does not exist, and so does the API, as for a report that never existed.
		await page.goto(`/reports/${b.reportId}`);
		await expect(page.getByText(messages.errors.hub_not_found)).toBeVisible();
		expect((await page.request.get(`/api/v1/reports/${b.reportId}`)).status()).toBe(404);
		expect((await page.request.get(`/api/v1/reports/${a.reportId}`)).status()).toBe(200);
	} finally {
		await context.close();
	}
});
