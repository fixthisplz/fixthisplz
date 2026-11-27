import { type APIRequestContext, expect, type Page } from "@playwright/test";
import { HUB_URL } from "./hub.js";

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

/** The allowed site of the seeded project. */
const SITE = "https://shop.example.com";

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
}

/** The reporter of the seed's first report: Settings → Privacy finds it. */
export const SEED_REPORTER = "a.visitor.with.a.long.address@example.com";

// Sends a report from the seeded site; the public endpoint takes 10 a minute from one address, and every worker seeds
// its own hub data from the same one, so a refusal for the rate waits and tries again.
async function sendReport(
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
 * second report anonymised at its reporter's request, and a pending invitation.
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

	const invitation = await post<{ link: string }>("/api/v1/invitations", {
		// Unique, since each worker seeds its own hub data and an address has one open invitation.
		email: `a.new.member.with.a.long.address.${Date.now()}.${Math.random().toString(36).slice(2)}@example.com`,
		role: "member",
		access: { scope: "all", rights: { reports: "write", settings: "read", notifications: "none" } },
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
	/** Opens the state to check, once the page's heading shows, and waits for it. */
	open?: (page: Page) => Promise<void>;
}

const openDialog = (button: string) => async (page: Page) => {
	await page.getByRole("button", { name: button, exact: true }).click();
	await expect(page.getByRole("dialog").getByRole("heading").first()).toBeVisible();
};

// Settings → Privacy with the seed's reporter found.
const findReporter = (email: string) => async (page: Page) => {
	await page.getByLabel("Reporter's e-mail").fill(email);
	await page.getByRole("button", { name: "Find", exact: true }).click();
	await expect(page.getByRole("heading", { name: /^Reports from this address/ })).toBeVisible();
};

/** Every screen of the hub, signed out and as the admin, with the dialogs, menus and panels they open. */
export function dashboardPages(seed: HubSeed): HubPage[] {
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
					.getByRole("checkbox", { name: /^Select report #/ })
					.first()
					.check();
				await expect(page.getByRole("region", { name: "Change the selected reports" })).toBeVisible();
			},
		},
		{
			name: "list, row menu",
			path: "/reports",
			open: async (page) => {
				await page
					.getByRole("button", { name: /^Actions for report #/ })
					.first()
					.click();
				await expect(page.getByRole("group", { name: /^Change report #/ })).toBeVisible();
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
					.getByRole("button", { name: /^Actions for report #/ })
					.first()
					.click();
				await expect(page.getByRole("group", { name: /^Change report #/ })).toBeVisible();
			},
		},
		{ name: "notifications", path: "/notifications" },
		{
			name: "bell panel",
			path: "/inbox",
			open: async (page) => {
				await page
					.getByRole("button", { name: /^Notifications/ })
					.first()
					.click();
				await expect(page.getByRole("heading", { name: "Notifications", level: 2 })).toBeVisible();
			},
		},
		{ name: "projects", path: "/projects" },
		{ name: "new project", path: "/projects", open: openDialog("New project") },
		{ name: "project general", path: `${project}/general` },
		{ name: "project widget", path: `${project}/widget` },
		{ name: "project addresses", path: `${project}/addresses` },
		{ name: "project members", path: `${project}/members` },
		{ name: "project notifications", path: `${project}/notifications` },
		{ name: "webhook dialog", path: `${project}/notifications`, open: openDialog("Add a webhook") },
		{ name: "webhook deliveries", path: `${project}/notifications/${seed.webhookId}` },
		{ name: "project statuses and priorities", path: `${project}/tracker` },
		{ name: "settings team", path: "/settings/team" },
		{ name: "invite dialog", path: "/settings/team", open: openDialog("Invite someone") },
		{ name: "settings general", path: "/settings/general" },
		{ name: "settings e-mail", path: "/settings/email" },
		{ name: "settings webhooks", path: "/settings/webhooks" },
		{ name: "settings jobs", path: "/settings/jobs" },
		{ name: "settings privacy", path: "/settings/privacy" },
		{ name: "settings privacy, reporter found", path: "/settings/privacy", open: findReporter(SEED_REPORTER) },
		{
			name: "settings privacy, nobody found",
			path: "/settings/privacy",
			open: findReporter("nobody.here@example.com"),
		},
		{
			name: "settings privacy, erase dialog",
			path: "/settings/privacy",
			open: async (page) => {
				await findReporter(SEED_REPORTER)(page);
				await openDialog("Erase…")(page);
			},
		},
		// The seed's own actions (project, webhook, invitation) give the audit its entries.
		{ name: "settings audit", path: "/settings/audit" },
		{ name: "settings audit, filtered to nothing", path: "/settings/audit?group=operations" },
		// The seed's backup gives the list its row.
		{ name: "settings backups", path: "/settings/backups" },
		{
			name: "settings backups, delete dialog",
			path: "/settings/backups",
			open: async (page) => {
				await page
					.getByRole("button", { name: /^Delete fixthisplz-/ })
					.first()
					.click();
				await expect(page.getByRole("dialog").getByRole("heading").first()).toBeVisible();
			},
		},
		{ name: "settings preferences", path: "/settings/preferences" },
		{ name: "profile account", path: "/profile/account" },
		{ name: "profile password", path: "/profile/password" },
		{ name: "profile sessions", path: "/profile/sessions" },
		{ name: "profile notifications", path: "/profile/notifications" },
		{ name: "not found", path: "/no-such-page" },
	];
}
