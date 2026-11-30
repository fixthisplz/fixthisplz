import { expect, test } from "@playwright/test";
import { fr } from "../src/ui/messages.fr.js";
import { messages } from "../src/ui/messages.js";
import { ADMIN_STATE, HUB_URL } from "./hub.js";

const PASSWORD = "une phrase de passe assez longue";

test("a French browser gets the dashboard in French, and choosing English reloads it in English", async ({
	browser,
}) => {
	// A person of their own, so the admin the other tests share keeps the automatic language.
	const admin = await browser.newContext({ baseURL: HUB_URL, storageState: ADMIN_STATE });
	const me = (await (await admin.request.get("/api/v1/me")).json()) as { csrfToken: string };
	const invited = await admin.request.post("/api/v1/invitations", {
		headers: { Origin: HUB_URL, "X-CSRF-Token": me.csrfToken },
		data: { email: `lena.${Date.now()}.${Math.random().toString(36).slice(2)}@example.com`, role: "admin" },
	});
	expect(invited.ok()).toBe(true);
	const { link } = (await invited.json()) as { link: string };
	await admin.close();

	const context = await browser.newContext({
		baseURL: HUB_URL,
		locale: "fr-FR",
		storageState: { cookies: [], origins: [] },
	});
	try {
		const page = await context.newPage();
		await page.goto("/sign-in");
		await expect(page.locator("html")).toHaveAttribute("lang", "fr");
		await expect(page.getByRole("heading", { name: fr.signIn.title })).toBeVisible();

		await page.goto(new URL(link).pathname);
		await page.getByLabel(fr.fields.name, { exact: true }).fill("Léna");
		await page.getByLabel(new RegExp(`^${fr.fields.password}`)).fill(PASSWORD);
		await page.getByRole("button", { name: fr.invitation.submit }).click();
		await expect(page.getByRole("heading", { name: fr.inbox.title, level: 1 })).toBeVisible();

		await page.goto("/profile/account");
		await page.getByRole("combobox", { name: fr.profile.language }).click();
		await page.getByRole("option", { name: "English" }).click();
		await page.getByRole("button", { name: fr.profile.saveLanguage }).click();

		await expect(page.locator("html")).toHaveAttribute("lang", "en");
		await expect(page.getByRole("heading", { name: messages.profile.title, level: 1 })).toBeVisible();
	} finally {
		await context.close();
	}
});
