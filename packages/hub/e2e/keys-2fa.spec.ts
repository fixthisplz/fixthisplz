import { request as apiRequest, type Browser, expect, type Page, test } from "@playwright/test";
import { messages } from "../src/ui/messages.js";
import { totpCode } from "../test/totp.js";
import { ADMIN_STATE, HUB_URL } from "./hub.js";

const PASSWORD = "a long enough password of theirs";

/** A person of their own, invited by the admin and signed in on a new page, so the shared admin is never changed. */
async function newPerson(
	browser: Browser,
	label: string,
): Promise<{ page: Page; email: string; close: () => Promise<void> }> {
	const email = `${label}.${Date.now()}.${Math.random().toString(36).slice(2)}@example.com`;
	const admin = await browser.newContext({ baseURL: HUB_URL, storageState: ADMIN_STATE });
	const me = (await (await admin.request.get("/api/v1/me")).json()) as { csrfToken: string };
	const invited = await admin.request.post("/api/v1/invitations", {
		headers: { Origin: HUB_URL, "X-CSRF-Token": me.csrfToken },
		data: {
			email,
			role: "member",
			access: { scope: "all", rights: { reports: "write", settings: "none", notifications: "none" } },
		},
	});
	expect(invited.ok(), await invited.text()).toBe(true);
	const { link } = (await invited.json()) as { link: string };
	await admin.close();

	const context = await browser.newContext({ baseURL: HUB_URL, storageState: { cookies: [], origins: [] } });
	const page = await context.newPage();
	await page.goto(new URL(link).pathname);
	await page.getByLabel(messages.fields.name, { exact: true }).fill("Kim");
	await page.getByLabel(new RegExp(`^${messages.fields.password}`)).fill(PASSWORD);
	await page.getByRole("button", { name: messages.invitation.submit }).click();
	await expect(page.getByRole("heading", { name: messages.inbox.title, level: 1 })).toBeVisible();
	return { page, email, close: () => context.close() };
}

/** Creates a key in Profile → API keys and answers the secret its *Copy it now* dialog shows. */
async function createKey(page: Page, name: string, readOnly: boolean): Promise<string> {
	const text = messages.apiKeys;
	await page.getByRole("button", { name: text.create, exact: true }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("textbox", { name: new RegExp(`^${text.name}`) }).fill(name);
	if (readOnly) await dialog.getByRole("checkbox", { name: new RegExp(`^${text.readOnly}`) }).check();
	await dialog.getByLabel(new RegExp(`^${text.password}`)).fill(PASSWORD);
	await dialog.getByRole("button", { name: text.submit, exact: true }).click();
	const shown = page.getByRole("dialog", { name: text.shownTitle });
	const secret = (await shown.locator(".key .mono").first().textContent()) ?? "";
	expect(secret).toMatch(/^sk_/);
	await shown.getByRole("button", { name: text.done }).click();
	return secret;
}

test("keys made in Profile call the API without a cookie, read-only ones only read, revoked ones stop", async ({
	browser,
}) => {
	const person = await newPerson(browser, "keys");
	// No cookie and no Origin: a script.
	const script = await apiRequest.newContext({ baseURL: HUB_URL });
	try {
		const { page } = person;
		await page.goto("/profile/keys");
		const full = await createKey(page, "Full key", false);
		const readOnly = await createKey(page, "Read-only key", true);
		const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

		const me = await script.get("/api/v1/me", { headers: bearer(full) });
		expect(me.status()).toBe(200);
		expect(((await me.json()) as { user: { email: string } }).user.email).toBe(person.email);
		expect((await script.get("/api/v1/reports", { headers: bearer(readOnly) })).status()).toBe(200);
		const write = await script.patch("/api/v1/me", { headers: bearer(readOnly), data: { name: "Changed" } });
		expect(write.status()).toBe(403);
		expect(((await write.json()) as { code: string }).code).toBe("hub_key_read_only");

		await page.getByRole("button", { name: messages.apiKeys.revokeLabel("Full key") }).click();
		await page.getByRole("dialog").getByRole("button", { name: messages.apiKeys.revokeSubmit }).click();
		await expect(page.getByRole("button", { name: messages.apiKeys.revokeLabel("Full key") })).toHaveCount(0);
		expect((await script.get("/api/v1/me", { headers: bearer(full) })).status()).toBe(401);
	} finally {
		await script.dispose();
		await person.close();
	}
});

test("an account without two-factor signs in with its password straight to the inbox", async ({ browser }) => {
	const person = await newPerson(browser, "password-only");
	await person.close();
	const context = await browser.newContext({ baseURL: HUB_URL, storageState: { cookies: [], origins: [] } });
	try {
		const page = await context.newPage();
		await page.goto("/sign-in");
		await page.getByLabel(messages.fields.email).fill(person.email);
		await page.getByLabel(messages.fields.password).fill(PASSWORD);
		await page.getByRole("button", { name: messages.signIn.submit, exact: true }).click();
		await expect(page.getByRole("heading", { name: messages.inbox.title, level: 1 })).toBeVisible();
	} finally {
		await context.close();
	}
});

test("two-factor turned on in Profile asks for a code at sign-in, and takes a recovery code once", async ({
	browser,
}) => {
	const person = await newPerson(browser, "two-factor");
	const text = messages.twoFactor;
	let secret = "";
	let recoveryCode = "";
	try {
		const { page } = person;
		await page.goto("/profile/two-factor");
		await page.getByRole("button", { name: text.turnOn, exact: true }).click();
		await page.getByLabel(new RegExp(`^${text.password}`)).fill(PASSWORD);
		await page.getByRole("button", { name: text.next, exact: true }).click();
		const link = await page.getByRole("link", { name: text.openApp }).getAttribute("href");
		secret = new URL(link ?? "").searchParams.get("secret") ?? "";
		expect(secret).not.toBe("");
		await page.getByLabel(new RegExp(`^${text.code}`)).fill(totpCode(secret));
		await page.getByRole("button", { name: text.confirm, exact: true }).click();
		const codes = page.getByRole("list", { name: text.codesLabel });
		recoveryCode = ((await codes.getByRole("listitem").first().textContent()) ?? "").trim();
		expect(recoveryCode).not.toBe("");
		await page.getByRole("button", { name: text.saved }).click();
		await expect(page.getByText(text.onIntro)).toBeVisible();
	} finally {
		await person.close();
	}

	// Signing in from another browser: the password, then a code from the app.
	const signIn = async (second: (page: Page) => Promise<void>) => {
		const context = await browser.newContext({ baseURL: HUB_URL, storageState: { cookies: [], origins: [] } });
		try {
			const page = await context.newPage();
			await page.goto("/sign-in");
			await page.getByLabel(messages.fields.email).fill(person.email);
			await page.getByLabel(messages.fields.password).fill(PASSWORD);
			await page.getByRole("button", { name: messages.signIn.submit, exact: true }).click();
			await expect(page.getByLabel(messages.twoFactorStep.code)).toBeFocused();
			await second(page);
		} finally {
			await context.close();
		}
	};
	const step = messages.twoFactorStep;
	await signIn(async (page) => {
		await page.getByLabel(step.code).fill(totpCode(secret));
		await page.getByRole("button", { name: step.submit, exact: true }).click();
		await expect(page.getByRole("heading", { name: messages.inbox.title, level: 1 })).toBeVisible();
	});
	const withRecovery = (expected: "in" | "refused") => async (page: Page) => {
		await page.getByRole("button", { name: step.useRecovery }).click();
		await page.getByLabel(step.recoveryCode).fill(recoveryCode);
		await page.getByRole("button", { name: step.submit, exact: true }).click();
		if (expected === "refused") {
			await expect(page.getByRole("alert")).toContainText(/\S/);
			return;
		}
		// A recovery code says how many are left before going on.
		await expect(page.getByText(step.codesLeft(9))).toBeVisible();
		await page.getByRole("button", { name: step.continue, exact: true }).click();
		await expect(page.getByRole("heading", { name: messages.inbox.title, level: 1 })).toBeVisible();
	};
	await signIn(withRecovery("in"));
	// Each recovery code works once.
	await signIn(withRecovery("refused"));
});
