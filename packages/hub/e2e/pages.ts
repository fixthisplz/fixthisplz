import { readFileSync, writeFileSync } from "node:fs";
import { type APIRequestContext, type Browser, type BrowserContext, expect, type Page } from "@playwright/test";
import { type Messages, messages } from "../src/ui/messages.js";
import { totpCode } from "../test/totp.js";
import { ADMIN, ADMIN_STATE, HUB_URL, SEED_STATE } from "./hub.js";

/** The widths every screen must fit (spec §13): a phone, a tablet, a laptop. */
export const WIDTHS = [390, 768, 1280] as const;

/** The boxes that scroll or clip sideways by design: the board's columns, wide tables, code, form fields, `.sr` text. */
const SIDEWAYS_BY_DESIGN = ".board, .table-wrap, pre, input, textarea, select, .sr";

/**
 * What is wider than its box: the page itself when it scrolls sideways, and every box that scrolls or cuts its
 * content sideways (the dashboard's main column clips, its screens scroll), except those of `SIDEWAYS_BY_DESIGN`,
 * text ending in an ellipsis, and text hidden for screen readers (1 px wide). Empty when everything fits.
 */
export function sidewaysOverflow(page: Page): Promise<string[]> {
	return page.evaluate((byDesign) => {
		const page = document.documentElement;
		const found =
			page.scrollWidth > page.clientWidth ? [`the page: ${page.scrollWidth} px in ${page.clientWidth}`] : [];
		for (const box of document.body.querySelectorAll<HTMLElement>("*")) {
			const style = getComputedStyle(box);
			if (style.overflowX === "visible" || style.textOverflow === "ellipsis") continue;
			if (box.clientWidth <= 1 || box.scrollWidth <= box.clientWidth + 1 || box.matches(byDesign)) continue;
			found.push(
				`${box.tagName.toLowerCase()}.${[...box.classList].join(".")}: ${box.scrollWidth} px in ${box.clientWidth}`,
			);
		}
		return found;
	}, SIDEWAYS_BY_DESIGN);
}

/** The allowed site of the seeded project, and of any project `sendReport()` sends to. */
export const SITE = "https://shop.example.com";

/** A context report.schema.json accepts, as the widget sends it. */
const context = {
	schema_version: 1,
	widget_version: "0.1.0",
	url: `${SITE}/checkout/payment/a-rather-long-path-that-a-narrow-screen-has-to-wrap?step=confirm&coupon=SPRING`,
	title: "Checkout",
	locale: "en-GB",
	timezone: "Europe/Paris",
	user_agent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
	viewport: "1280x720",
	element: null,
	console: [],
	network: [],
};

/** What `seedHub()` created, for the paths of `dashboardPages()`. */
export interface HubSeed {
	projectId: number;
	reportId: number;
	webhookId: number;
	/** A second report, anonymised at its reporter's request. */
	anonymisedReportId: number;
	/** The pending invitation's page, `/invitations/<token>`. */
	invitationPath: string;
	/** A member who uses two-factor: their name, e-mail, password and the secret their codes come from. */
	twoFactorMember: { name: string; email: string; password: string; secret: string };
}

/**
 * Makes a member who uses two-factor from an invitation link, through the API with plain `fetch`, so their session
 * never replaces the admin's in the seeding request context: accepting signs them in, then setup and a code.
 */
async function twoFactorMember(link: string): Promise<{ password: string; secret: string }> {
	const password = "a member's battery staple";
	let cookie = "";
	let csrfToken = "";
	const send = async <T>(path: string, data: unknown): Promise<T> => {
		const response = await fetch(`${HUB_URL}${path}`, {
			method: "POST",
			headers: { Origin: HUB_URL, "Content-Type": "application/json", cookie, "X-CSRF-Token": csrfToken },
			body: JSON.stringify(data),
		});
		expect(response.ok, `${path}: ${response.status} ${await response.clone().text()}`).toBe(true);
		const set = response.headers.getSetCookie().map((line) => line.split(";")[0]);
		if (set.length > 0) cookie = set.join("; ");
		return (await response.json()) as T;
	};
	const token = new URL(link).pathname.split("/").at(-1) ?? "";
	csrfToken = (await send<{ csrfToken: string }>(`/api/v1/invitations/accept/${token}`, { name: "Nora", password }))
		.csrfToken;
	const { secret } = await send<{ secret: string }>("/api/v1/me/two-factor/setup", { password });
	await send("/api/v1/me/two-factor/confirm", { code: totpCode(secret) });
	return { password, secret };
}

/** The reporter of the seed's first report: Settings → Privacy finds it. */
export const SEED_REPORTER = "a.visitor.with.a.long.address@example.com";

/**
 * Sends a report from `SITE` to a project allowing it, with a valid context; the public endpoint takes 10 a minute
 * from one address, and every worker sends from the same one, so a refusal for the rate waits and tries again.
 */
export async function sendReport(
	request: APIRequestContext,
	publicKey: string,
	multipart: Record<string, string | { name: string; mimeType: string; buffer: Buffer }>,
): Promise<{ id: number }> {
	for (let attempt = 0; ; attempt++) {
		const response = await request.post(`/api/v1/projects/${publicKey}/reports`, {
			headers: { Origin: SITE },
			multipart: { context: JSON.stringify(context), ...multipart },
		});
		if (response.status() !== 429 || attempt === 20) return ok<{ id: number }>(Promise.resolve(response));
		await new Promise((done) => setTimeout(done, 5_000));
	}
}

/**
 * Creates through the API, as the signed-in admin of `request`, what every screen needs to show its content: a project
 * with a long name and an allowed site, a report sent from that site with `screenshot` (a JPEG) and a long page
 * address, a note on it, a webhook to a closed local port (so the report's delivery fails and its job retries), a
 * second report anonymised at its reporter's request, a pending invitation, a read-only API key, and a backup.
 */
export async function seedHub(request: APIRequestContext, screenshot: Buffer): Promise<HubSeed> {
	const me = await ok<{ csrfToken: string }>(request.get("/api/v1/me"));
	const headers = { Origin: HUB_URL, "X-CSRF-Token": me.csrfToken };
	const post = <T>(path: string, data: unknown) => ok<T>(request.post(path, { headers, data }));

	const project = await post<{ id: number; key: { publicKey: string } }>("/api/v1/projects", {
		name: "The online shop of the Grand Hotel of Saint-Jean-de-Luz",
	});
	await post(`/api/v1/projects/${project.id}/origins`, { origin: SITE });

	// Before the report, so the report's event gives the webhook a failing delivery and a job retrying it.
	const { webhook } = await post<{ webhook: { id: number } }>(`/api/v1/projects/${project.id}/webhooks`, {
		url: "http://127.0.0.1:9/hooks/services/T00000000/B00000000/a-long-secret-looking-path",
		format: "slack",
		events: ["report.created", "report.status_changed"],
	});
	const sent = await sendReport(request, project.key.publicKey, {
		description:
			"The Buy now button does nothing on the payment step, and the total under it overlaps the coupon field when the coupon is long.",
		reporter_email: SEED_REPORTER,
		screenshot: { name: "screenshot.jpg", mimeType: "image/jpeg", buffer: screenshot },
	});
	await post(`/api/v1/reports/${sent.id}/notes`, {
		body: "Reproduced on a phone: https://shop.example.com/checkout/payment/a-rather-long-path-that-a-narrow-screen-has-to-wrap",
		mentions: [],
	});

	// Unique per worker, so the erasure takes this worker's report only.
	const erasedReporter = `erased.${Date.now()}.${Math.random().toString(36).slice(2)}@example.com`;
	const anonymised = await sendReport(request, project.key.publicKey, {
		description: "Please remove what I sent.",
		reporter_email: erasedReporter,
	});
	await post("/api/v1/privacy/reporter/erase", {
		email: erasedReporter,
		reportIds: [anonymised.id],
		mode: "anonymise",
	});

	const memberEmail = `nora.${Date.now()}.${Math.random().toString(36).slice(2)}@example.com`;
	const memberInvitation = await post<{ link: string }>("/api/v1/invitations", {
		email: memberEmail,
		role: "member",
		access: { scope: "all", rights: { reports: "read", settings: "none", notifications: "none" } },
	});
	const member = await twoFactorMember(memberInvitation.link);

	const invitation = await post<{ link: string }>("/api/v1/invitations", {
		// Unique, since each worker seeds its own hub data and an address has one open invitation.
		email: `a.new.member.with.a.long.address.${Date.now()}.${Math.random().toString(36).slice(2)}@example.com`,
		role: "member",
		access: { scope: "all", rights: { reports: "write", settings: "read", notifications: "none" } },
	});

	// A key for the lists of Profile → API keys and Settings → Security. Each run of the key-shown state makes one more:
	// the limit is raised so the runs of every width and language fit.
	await request.patch("/api/v1/settings/security", { headers, data: { apiKeysPerPerson: 100 } });
	await post("/api/v1/me/keys", {
		name: "Nightly export to the finance team's spreadsheet",
		readOnly: true,
		expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString(),
		password: ADMIN.password,
	});

	// A backup for Settings → Backups' list; another worker's may be the one being written (409).
	const backUp = await request.post("/api/v1/backups", { headers });
	expect([202, 409], await backUp.text()).toContain(backUp.status());
	await expect
		.poll(async () => (await ok<{ backups: unknown[] }>(request.get("/api/v1/backups"))).backups.length, {
			timeout: 20_000,
		})
		.toBeGreaterThan(0);

	return {
		projectId: project.id,
		reportId: sent.id,
		webhookId: webhook.id,
		anonymisedReportId: anonymised.id,
		invitationPath: new URL(invitation.link).pathname,
		twoFactorMember: { name: "Nora", email: memberEmail, ...member },
	};
}

async function ok<T = unknown>(answer: ReturnType<APIRequestContext["get"]>): Promise<T> {
	const response = await answer;
	expect(response.ok(), `${response.url()}: ${response.status()} ${await response.text()}`).toBe(true);
	return (await response.json()) as T;
}

/** A screen to check: where it is, and what to do there to reach the state to check (a dialog, a menu). */
export interface HubPage {
	name: string;
	path: string;
	/** Visited without the admin's session. */
	signedOut?: boolean;
	/** Prepares the page before it loads (a route answering otherwise). */
	prepare?: (page: Page) => Promise<void>;
	/** Opens the state to check, once the page's heading shows, and waits for it. */
	open?: (page: Page) => Promise<void>;
}

// Signs the seed's two-factor member in from the sign-in page, password then code.
const signInWithCode = (text: Messages, member: HubSeed["twoFactorMember"]) => async (page: Page) => {
	await page.getByLabel(text.fields.email).fill(member.email);
	await page.getByLabel(text.fields.password).fill(member.password);
	await page.getByRole("button", { name: text.signIn.submit, exact: true }).click();
	await page.getByLabel(text.twoFactorStep.code).fill(totpCode(member.secret));
	await page.getByRole("button", { name: text.twoFactorStep.submit, exact: true }).click();
	await expect(page.getByRole("navigation").first()).toBeVisible();
};

// The member's Profile → Two-factor, signed in with their code.
const memberTwoFactor = (text: Messages, member: HubSeed["twoFactorMember"]) => async (page: Page) => {
	await signInWithCode(text, member)(page);
	await page.goto("/profile/two-factor");
	await expect(page.getByText(text.twoFactor.onIntro)).toBeVisible();
};

/** The start of a text a function builds, up to its first argument: a role name whatever the number or name in it. */
export const startOf = (text: (marker: never) => string) => {
	const marker = "\u0000";
	const built = text(marker as never);
	return new RegExp(`^${built.slice(0, built.indexOf(marker)).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
};

const openDialog = (button: string) => async (page: Page) => {
	await page.getByRole("button", { name: button, exact: true }).click();
	await expect(page.getByRole("dialog").getByRole("heading").first()).toBeVisible();
};

// Settings → Privacy with the seed's reporter found.
const findReporter = (text: Messages["privacySettings"], email: string) => async (page: Page) => {
	await page.getByLabel(text.reporterEmail).fill(email);
	await page.getByRole("button", { name: text.find, exact: true }).click();
	await expect(page.getByRole("heading", { name: startOf(text.ownTitle) })).toBeVisible();
};

// A Select's list, open.
const openSelect = (label: string) => async (page: Page) => {
	await page.getByRole("combobox", { name: label }).click();
	await expect(page.getByRole("listbox", { name: label })).toBeVisible();
};

/**
 * Every screen of the hub, signed out and as the admin, with the dialogs, menus and panels they open, found by the
 * texts of the language the page is shown in.
 */
export function dashboardPages(seed: HubSeed, text: Messages): HubPage[] {
	const project = `/projects/${seed.projectId}`;
	const report = `/reports/${seed.reportId}`;
	// The board shows one project at a time; other tests add projects of their own.
	const board = `?project=${seed.projectId}`;
	return [
		{ name: "sign-in", path: "/sign-in", signedOut: true },
		{ name: "forgot password", path: "/forgot-password", signedOut: true },
		{ name: "sign-in link request", path: "/sign-in/email", signedOut: true },
		{ name: "reset password", path: "/reset-password/a-token-the-page-only-uses-on-click", signedOut: true },
		{ name: "sign-in link", path: "/sign-in/link/a-token-the-page-only-uses-on-click", signedOut: true },
		{ name: "invitation", path: seed.invitationPath, signedOut: true },
		{ name: "inbox", path: "/inbox" },
		{ name: "inbox, report open", path: `/inbox/${seed.reportId}` },
		{ name: "list", path: "/reports" },
		{
			name: "list, row selected",
			path: "/reports",
			open: async (page) => {
				await page
					.getByRole("checkbox", { name: startOf(text.reports.bulk.selectReport) })
					.first()
					.check();
				await expect(page.getByRole("region", { name: text.reports.bulk.label })).toBeVisible();
			},
		},
		{
			name: "list, row menu",
			path: "/reports",
			open: async (page) => {
				await page
					.getByRole("button", { name: startOf(text.reports.menu.open) })
					.first()
					.click();
				await expect(page.getByRole("group", { name: startOf(text.reports.menu.label) })).toBeVisible();
			},
		},
		{ name: "report", path: report },
		{ name: "report, anonymised", path: `/reports/${seed.anonymisedReportId}` },
		{ name: "board", path: `/board${board}` },
		{ name: "board, report open", path: `/board/${seed.reportId}${board}` },
		{
			name: "board, card menu",
			path: `/board${board}`,
			open: async (page) => {
				await page
					.getByRole("button", { name: startOf(text.reports.menu.open) })
					.first()
					.click();
				await expect(page.getByRole("group", { name: startOf(text.reports.menu.label) })).toBeVisible();
			},
		},
		{ name: "notifications", path: "/notifications" },
		{
			name: "bell panel",
			path: "/inbox",
			open: async (page) => {
				await page
					.getByRole("button", { name: new RegExp(`^${text.bell.title}`) })
					.first()
					.click();
				await expect(page.getByRole("heading", { name: text.bell.title, level: 2 })).toBeVisible();
			},
		},
		{ name: "projects", path: "/projects" },
		{ name: "new project", path: "/projects", open: openDialog(text.projects.create) },
		{ name: "project general", path: `${project}/general` },
		{ name: "project widget", path: `${project}/widget` },
		{ name: "project addresses", path: `${project}/addresses` },
		{ name: "project members", path: `${project}/members` },
		{ name: "project notifications", path: `${project}/notifications` },
		{ name: "webhook dialog", path: `${project}/notifications`, open: openDialog(text.webhooks.add) },
		{ name: "webhook deliveries", path: `${project}/notifications/${seed.webhookId}` },
		{ name: "project statuses and priorities", path: `${project}/tracker` },
		{ name: "settings team", path: "/settings/team" },
		{ name: "invite dialog", path: "/settings/team", open: openDialog(text.team.invite) },
		{
			name: "team, turn off two-factor",
			path: "/settings/team",
			open: async (page) => {
				const row = page.getByRole("row").filter({ hasText: seed.twoFactorMember.email });
				await row.getByRole("button", { name: text.team.editLabel(seed.twoFactorMember.name) }).click();
				await page.getByRole("dialog").getByRole("button", { name: text.team.turnOffTwoFactor }).click();
				await expect(
					page.getByRole("dialog", { name: text.team.turnOffTwoFactorTitle(seed.twoFactorMember.name) }),
				).toBeVisible();
			},
		},
		{ name: "settings general", path: "/settings/general" },
		{
			name: "settings general, language list",
			path: "/settings/general",
			open: openSelect(text.generalSettings.defaultLanguage),
		},
		{ name: "settings e-mail", path: "/settings/email" },
		{ name: "settings webhooks", path: "/settings/webhooks" },
		{ name: "settings jobs", path: "/settings/jobs" },
		{ name: "settings privacy", path: "/settings/privacy" },
		{
			name: "settings privacy, reporter found",
			path: "/settings/privacy",
			open: findReporter(text.privacySettings, SEED_REPORTER),
		},
		{
			name: "settings privacy, nobody found",
			path: "/settings/privacy",
			open: findReporter(text.privacySettings, "nobody.here@example.com"),
		},
		{
			name: "settings privacy, erase dialog",
			path: "/settings/privacy",
			open: async (page) => {
				await findReporter(text.privacySettings, SEED_REPORTER)(page);
				await openDialog(text.privacySettings.erase)(page);
			},
		},
		// The seed's own actions (project, webhook, invitation) give the audit its entries.
		{ name: "settings security", path: "/settings/security" },
		{
			name: "settings security, revoke dialog",
			path: "/settings/security",
			open: async (page) => {
				await page
					.getByRole("button", { name: startOf(text.apiKeys.revokeLabel) })
					.first()
					.click();
				await expect(page.getByRole("dialog").getByRole("heading").first()).toBeVisible();
			},
		},
		{ name: "settings audit", path: "/settings/audit" },
		{ name: "settings audit, filtered to nothing", path: "/settings/audit?group=operations" },
		// The seed's backup gives the list its row.
		{ name: "settings backups", path: "/settings/backups" },
		{
			name: "settings backups, delete dialog",
			path: "/settings/backups",
			open: async (page) => {
				await page
					.getByRole("button", { name: startOf(text.backupSettings.delete) })
					.first()
					.click();
				await expect(page.getByRole("dialog").getByRole("heading").first()).toBeVisible();
			},
		},
		{ name: "settings preferences", path: "/settings/preferences" },
		{ name: "profile account", path: "/profile/account" },
		{ name: "profile account, language list", path: "/profile/account", open: openSelect(text.profile.language) },
		{ name: "profile password", path: "/profile/password" },
		{ name: "profile sessions", path: "/profile/sessions" },
		{ name: "profile API keys", path: "/profile/keys" },
		{ name: "profile API keys, create dialog", path: "/profile/keys", open: openDialog(text.apiKeys.create) },
		{
			name: "profile API keys, key shown",
			path: "/profile/keys",
			open: async (page) => {
				await openDialog(text.apiKeys.create)(page);
				const dialog = page.getByRole("dialog");
				await dialog
					.getByRole("textbox", { name: new RegExp(`^${text.apiKeys.name}`) })
					.fill("A key made by the responsive check");
				await dialog.getByLabel(new RegExp(`^${text.apiKeys.password}`)).fill(ADMIN.password);
				await dialog.getByRole("button", { name: text.apiKeys.submit, exact: true }).click();
				await expect(page.getByRole("dialog", { name: text.apiKeys.shownTitle })).toBeVisible();
			},
		},
		{ name: "profile two-factor, off", path: "/profile/two-factor" },
		{
			name: "profile two-factor, QR code",
			path: "/profile/two-factor",
			open: async (page) => {
				await page.getByRole("button", { name: text.twoFactor.turnOn, exact: true }).click();
				await page.getByLabel(new RegExp(`^${text.twoFactor.password}`)).fill(ADMIN.password);
				await page.getByRole("button", { name: text.twoFactor.next, exact: true }).click();
				await expect(page.getByRole("img", { name: text.twoFactor.qrLabel })).toBeVisible();
			},
		},
		{
			name: "profile two-factor, wrong code",
			path: "/profile/two-factor",
			open: async (page) => {
				await page.getByRole("button", { name: text.twoFactor.turnOn, exact: true }).click();
				await page.getByLabel(new RegExp(`^${text.twoFactor.password}`)).fill(ADMIN.password);
				await page.getByRole("button", { name: text.twoFactor.next, exact: true }).click();
				await page.getByLabel(new RegExp(`^${text.twoFactor.code}`)).fill("000000");
				await page.getByRole("button", { name: text.twoFactor.confirm, exact: true }).click();
				await expect(page.getByText(text.twoFactor.wrongCode)).toBeVisible();
			},
		},
		{
			name: "profile two-factor, on",
			path: "/sign-in",
			signedOut: true,
			open: memberTwoFactor(text, seed.twoFactorMember),
		},
		{
			name: "profile two-factor, recovery codes",
			path: "/sign-in",
			signedOut: true,
			open: async (page) => {
				await memberTwoFactor(text, seed.twoFactorMember)(page);
				const fresh = page.getByRole("region", { name: text.twoFactor.newCodes });
				await fresh.getByLabel(new RegExp(`^${text.twoFactor.password}`)).fill(seed.twoFactorMember.password);
				await fresh.getByRole("button", { name: text.twoFactor.newCodesSubmit, exact: true }).click();
				await expect(page.getByRole("list", { name: text.twoFactor.codesLabel })).toBeVisible();
			},
		},
		{
			name: "sign-in, code step",
			path: "/sign-in",
			signedOut: true,
			open: async (page) => {
				await page.getByLabel(text.fields.email).fill(seed.twoFactorMember.email);
				await page.getByLabel(text.fields.password).fill(seed.twoFactorMember.password);
				await page.getByRole("button", { name: text.signIn.submit, exact: true }).click();
				await expect(page.getByLabel(text.twoFactorStep.code)).toBeFocused();
			},
		},
		{
			// A real lockout would hold the shared member for every other check: the hub's answer is played instead.
			name: "sign-in, code step locked",
			path: "/sign-in",
			signedOut: true,
			prepare: async (page) => {
				await page.route("**/api/v1/sign-in/two-factor", (route) =>
					route.fulfill({
						status: 429,
						headers: { "Retry-After": "3540" },
						json: { code: "hub_sign_in_locked", message: "Too many wrong codes." },
					}),
				);
			},
			open: async (page) => {
				await page.getByLabel(text.fields.email).fill(seed.twoFactorMember.email);
				await page.getByLabel(text.fields.password).fill(seed.twoFactorMember.password);
				await page.getByRole("button", { name: text.signIn.submit, exact: true }).click();
				await page.getByLabel(text.twoFactorStep.code).fill("000000");
				await page.getByRole("button", { name: text.twoFactorStep.submit, exact: true }).click();
				await expect(page.getByText(text.twoFactorStep.locked(59))).toBeVisible();
			},
		},
		{
			// The member's recovery codes are not spent here: the code from the app signs in, the answer then says
			// what a recovery code's would.
			name: "sign-in, recovery codes left",
			path: "/sign-in",
			signedOut: true,
			prepare: async (page) => {
				await page.route("**/api/v1/sign-in/two-factor", async (route) => {
					const response = await route.fetch();
					await route.fulfill({ response, json: { ...(await response.json()), recoveryCodesLeft: 0 } });
				});
			},
			open: async (page) => {
				await page.getByLabel(text.fields.email).fill(seed.twoFactorMember.email);
				await page.getByLabel(text.fields.password).fill(seed.twoFactorMember.password);
				await page.getByRole("button", { name: text.signIn.submit, exact: true }).click();
				await page.getByLabel(text.twoFactorStep.code).fill(totpCode(seed.twoFactorMember.secret));
				await page.getByRole("button", { name: text.twoFactorStep.submit, exact: true }).click();
				await expect(page.getByRole("button", { name: text.twoFactorStep.continue, exact: true })).toBeFocused();
			},
		},
		{
			// The shared hub cannot require two-factor of its admin, who signs every other check in: the page is
			// checked with the hub's `GET /me` answering the admin held.
			name: "two-factor required",
			path: "/inbox",
			prepare: async (page) => {
				await page.route("**/api/v1/me", async (route) => {
					const response = await route.fetch();
					const me = await response.json();
					await route.fulfill({ response, json: { ...me, twoFactor: { enabled: false, required: true } } });
				});
			},
		},
		{ name: "profile notifications", path: "/profile/notifications" },
		{ name: "API reference", path: "/api/docs" },
		{ name: "API reference, signed out", path: "/api/docs", signedOut: true },
		{ name: "not found", path: "/no-such-page" },
	];
}

/**
 * Seeds the hub as the admin of `context` for the checks of every page (`seedHub()` with a real screenshot, so the
 * report pane lays out a picture of a page as it does in use) and writes it to `SEED_STATE`: the setup project does it
 * once, as the public endpoint takes 10 reports a minute from one address.
 */
export async function seedPages(context: BrowserContext): Promise<void> {
	const shooter = await context.newPage();
	await shooter.setViewportSize({ width: 1280, height: 720 });
	await shooter.setContent('<body style="margin:0;background:linear-gradient(135deg,#f5d0a9,#7aa9d6)">');
	const seed = await seedHub(context.request, await shooter.screenshot({ type: "jpeg" }));
	await shooter.close();
	writeFileSync(SEED_STATE, JSON.stringify(seed));
}

/** What `seedPages()` seeded; read in `beforeAll`, once the setup project ran. */
export function readSeed(): HubSeed {
	return JSON.parse(readFileSync(SEED_STATE, "utf8")) as HubSeed;
}

/**
 * The names of `dashboardPages()`, for one test per page: the seed exists only once `beforeAll` ran, so the list is
 * built from placeholder ids and each test finds its page with `openPage()`.
 */
export const PAGE_NAMES = dashboardPages(
	{
		projectId: 0,
		reportId: 0,
		webhookId: 0,
		anonymisedReportId: 0,
		invitationPath: "",
		twoFactorMember: { name: "", email: "", password: "", secret: "" },
	},
	messages,
).map(({ name }) => name);

/**
 * Opens the page `name` of `dashboardPages(seed, text)` in a new browser context (signed out or as the admin) at this
 * viewport width, browser locale and colour scheme, in the state its `open` reaches; the caller closes the context.
 */
export async function openPage(
	browser: Browser,
	seed: HubSeed,
	name: string,
	options: { width: number; text?: Messages; locale?: string; colorScheme?: "light" | "dark" },
): Promise<{ context: BrowserContext; page: Page }> {
	const target = dashboardPages(seed, options.text ?? messages).find((candidate) => candidate.name === name);
	if (!target) throw new Error(`no page ${name}`);
	const context = await browser.newContext({
		baseURL: HUB_URL,
		locale: options.locale ?? "en-US",
		colorScheme: options.colorScheme ?? "light",
		viewport: { width: options.width, height: 900 },
		storageState: target.signedOut ? { cookies: [], origins: [] } : ADMIN_STATE,
	});
	try {
		const page = await context.newPage();
		await target.prepare?.(page);
		await page.goto(target.path);
		await expect(page.locator("h1").first()).toBeVisible();
		await target.open?.(page);
		return { context, page };
	} catch (error) {
		await context.close();
		throw error;
	}
}
