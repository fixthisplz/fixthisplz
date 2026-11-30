// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import type { AuditEntry } from "../../src/shared/audit.js";
import {
	DEFAULT_BACKUP_SETTINGS,
	DEFAULT_GENERAL_SETTINGS,
	DEFAULT_PRIVACY_SETTINGS,
} from "../../src/shared/settings-values.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { AuditSettingsPage } from "../../src/ui/pages/AuditSettingsPage.js";
import { BackupSettingsPage } from "../../src/ui/pages/BackupSettingsPage.js";
import { EmailSettingsPage } from "../../src/ui/pages/EmailSettingsPage.js";
import { GeneralSettingsPage } from "../../src/ui/pages/GeneralSettingsPage.js";
import { JobsSettingsPage } from "../../src/ui/pages/JobsSettingsPage.js";
import { PreferencesPage } from "../../src/ui/pages/PreferencesPage.js";
import { PrivacySettingsPage } from "../../src/ui/pages/PrivacySettingsPage.js";
import { TeamPage } from "../../src/ui/pages/TeamPage.js";
import { WebhookSettingsPage } from "../../src/ui/pages/WebhookSettingsPage.js";
import { queryKeys } from "../../src/ui/query-client.js";
import { SettingsIndex } from "../../src/ui/SettingsScreen.js";
import { Shell } from "../../src/ui/Shell.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

const text = messages.preferences;
const AUDIT: AuditEntry[] = [
	{
		id: 2,
		at: "2026-11-26T10:00:00.000Z",
		actor: { id: null, name: "Mia" },
		action: "user.role_changed",
		group: "team",
		project: null,
		target: { kind: "user", id: "u2" },
		data: { name: "Nora", from: "member", to: "admin" },
	},
	{
		id: 1,
		at: "2026-11-26T09:00:00.000Z",
		actor: null,
		action: "retention.ran",
		group: "privacy",
		project: { id: null, name: "Shop" },
		target: null,
		data: {},
	},
];
const person = (role: "admin" | "member"): Me => ({
	user: { id: "u1", name: "Ada", email: "ada@example.com", role, language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "Acme bugs", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required: false },
	tips: { enabled: false },
});

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/me/preferences") return { closeReportOnClickOutside: false, showTips: true };
		if (path === "/settings/general") return { ...DEFAULT_GENERAL_SETTINGS, hubName: "Acme bugs" };
		if (path === "/settings/privacy") return DEFAULT_PRIVACY_SETTINGS;
		if (path === "/settings/backups") return DEFAULT_BACKUP_SETTINGS;
		if (path === "/users") return { users: [] };
		if (path === "/projects") return { projects: [] };
		if (path.startsWith("/audit")) return { entries: AUDIT, next: null };
		return new Promise(() => {});
	});
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderSettings(role: "admin" | "member", path: string) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, person(role));
	const router = createMemoryRouter(
		[
			{
				path: "/",
				Component: Shell,
				children: [
					{ path: "settings", Component: SettingsIndex },
					{ path: "settings/team", Component: TeamPage },
					{ path: "settings/general", Component: GeneralSettingsPage },
					{ path: "settings/email", Component: EmailSettingsPage },
					{ path: "settings/webhooks", Component: WebhookSettingsPage },
					{ path: "settings/jobs", Component: JobsSettingsPage },
					{ path: "settings/privacy", Component: PrivacySettingsPage },
					{ path: "settings/audit", Component: AuditSettingsPage },
					{ path: "settings/backups", Component: BackupSettingsPage },
					{ path: "settings/preferences", Component: PreferencesPage },
				],
			},
		],
		{ initialEntries: [path] },
	);
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return { router, client };
}

const sections = () =>
	within(screen.getByRole("navigation", { name: messages.settings.sections }))
		.getAllByRole("link")
		.map((link) => link.textContent);
const option = () => screen.findByRole("checkbox", { name: text.closeOnClickOutside });

describe("Settings", () => {
	it("is in a member's rail, with Preferences as its only section", async () => {
		renderSettings("member", "/settings/preferences");
		const rail = screen.getByRole("navigation", { name: messages.nav.triage });
		expect(within(rail).getByRole("link", { name: messages.nav.settings })).not.toBeNull();
		await option();
		expect(sections()).toEqual([text.title]);
	});

	it("gives an admin Team, General, E-mail, Webhooks, Jobs, Privacy, Security, Audit, Backups then Preferences", async () => {
		renderSettings("admin", "/settings/preferences");
		await option();
		expect(sections()).toEqual([
			messages.team.title,
			messages.generalSettings.title,
			messages.settings.email.title,
			messages.settings.webhooks.title,
			messages.settings.jobs.title,
			messages.privacySettings.title,
			messages.securitySettings.title,
			messages.audit.title,
			messages.backupSettings.title,
			text.title,
		]);
	});

	it("shows the hub's name at the top of the rail", async () => {
		renderSettings("member", "/settings/preferences");
		const brand = screen.getByRole("link", { name: "Acme bugs" });
		expect(brand.textContent).toBe("Acme bugs");
	});

	it("opens on Team for an admin and on Preferences for a member", async () => {
		const { router: admin } = renderSettings("admin", "/settings");
		await waitFor(() => expect(admin.state.location.pathname).toBe("/settings/team"));
		cleanup();
		const { router: member } = renderSettings("member", "/settings");
		await waitFor(() => expect(member.state.location.pathname).toBe("/settings/preferences"));
	});

	it.each([
		"/settings/team",
		"/settings/general",
		"/settings/email",
		"/settings/webhooks",
		"/settings/jobs",
		"/settings/privacy",
		"/settings/audit",
		"/settings/backups",
	])("sends a member opening %s to Preferences", async (path) => {
		const { router } = renderSettings("member", path);
		await waitFor(() => expect(router.state.location.pathname).toBe("/settings/preferences"));
	});
});

describe("GeneralSettingsPage", () => {
	const general = messages.generalSettings;
	const nameField = () =>
		screen.findByRole("textbox", { name: new RegExp(`^${general.hubName}`) }) as Promise<HTMLInputElement>;

	it("shows the stored name and saves a new one, the rail following", async () => {
		vi.mocked(api.patch).mockResolvedValue({ ...DEFAULT_GENERAL_SETTINGS, hubName: "Shop team" });
		const { client } = renderSettings("admin", "/settings/general");
		const field = await nameField();
		await waitFor(() => expect(field.value).toBe("Acme bugs"));

		fireEvent.change(field, { target: { value: "Shop team" } });
		fireEvent.click(screen.getByRole("button", { name: messages.deliverySettings.save }));

		await screen.findByText(messages.deliverySettings.saved);
		expect(api.patch).toHaveBeenCalledWith("/settings/general", { hubName: "Shop team" });
		expect(client.getQueryData<Me>(queryKeys.me)?.hub.name).toBe("Shop team");
		expect(screen.getByRole("link", { name: "Shop team" })).not.toBeNull();
	});

	it("saves the default language, each named in itself", async () => {
		vi.mocked(api.patch).mockResolvedValue({ ...DEFAULT_GENERAL_SETTINGS, defaultLanguage: "fr" });
		renderSettings("admin", "/settings/general");
		const language = await screen.findByRole("combobox", { name: general.defaultLanguage });
		expect(language.textContent).toBe("English");

		fireEvent.click(language);
		const french = screen.getByRole("option", { name: "Français" });
		expect(french.getAttribute("lang")).toBe("fr");
		fireEvent.click(french);
		fireEvent.click(screen.getByRole("button", { name: messages.deliverySettings.save }));

		await screen.findByText(messages.deliverySettings.saved);
		expect(api.patch).toHaveBeenCalledWith("/settings/general", { defaultLanguage: "fr" });
	});

	it("saves the bell's refresh interval and keeps its notifications forever, the bell following", async () => {
		const answer = { ...DEFAULT_GENERAL_SETTINGS, notificationRefreshSeconds: 60, notificationRetentionDays: null };
		vi.mocked(api.patch).mockResolvedValue(answer);
		const { client } = renderSettings("admin", "/settings/general");
		const refresh = (await screen.findByRole("spinbutton", {
			name: new RegExp(`^${general.fields.notificationRefreshSeconds.label}`),
		})) as HTMLInputElement;
		expect(refresh.value).toBe("30");
		expect(screen.getByText("10-600 seconds · default 30 seconds")).not.toBeNull();

		fireEvent.change(refresh, { target: { value: "60" } });
		fireEvent.click(
			screen.getByRole("checkbox", {
				name: messages.deliverySettings.keepForeverOf(general.fields.notificationRetentionDays.label),
			}),
		);
		fireEvent.click(screen.getByRole("button", { name: messages.deliverySettings.save }));

		await screen.findByText(messages.deliverySettings.saved);
		expect(api.patch).toHaveBeenCalledWith("/settings/general", {
			notificationRefreshSeconds: 60,
			notificationRetentionDays: null,
		});
		expect(client.getQueryData<Me>(queryKeys.me)?.hub.notificationRefreshSeconds).toBe(60);
	});

	it("hides the tips for everyone", async () => {
		vi.mocked(api.patch).mockResolvedValue({ ...DEFAULT_GENERAL_SETTINGS, tipsEnabled: false });
		renderSettings("admin", "/settings/general");
		const tips = (await screen.findByRole("checkbox", { name: general.tipsEnabled })) as HTMLInputElement;
		await waitFor(() => expect(tips.checked).toBe(true));

		fireEvent.click(tips);
		fireEvent.click(screen.getByRole("button", { name: messages.deliverySettings.save }));

		await screen.findByText(messages.deliverySettings.saved);
		expect(api.patch).toHaveBeenCalledWith("/settings/general", { tipsEnabled: false });
	});

	it("says why when the hub refuses", async () => {
		vi.mocked(api.patch).mockRejectedValue(new ApiError(400, "hub_invalid_request", "hubName: too long"));
		renderSettings("admin", "/settings/general");
		const field = await nameField();
		await waitFor(() => expect(field.value).toBe("Acme bugs"));

		fireEvent.change(field, { target: { value: "Shop team" } });
		fireEvent.click(screen.getByRole("button", { name: messages.deliverySettings.save }));

		await waitFor(() => expect(screen.getByRole("alert").textContent).not.toBe(""));
		expect(screen.queryByText(messages.deliverySettings.saved)).toBeNull();
	});
});

describe("PreferencesPage", () => {
	it("shows the stored option, off by default", async () => {
		renderSettings("member", "/settings/preferences");
		expect(screen.getByRole("heading", { level: 2, name: text.title })).not.toBeNull();
		const box = (await option()) as HTMLInputElement;
		await waitFor(() => expect(api.get).toHaveBeenCalledWith("/me/preferences"));
		expect(box.checked).toBe(false);
	});

	it("shows no option until the hub answers, and says why when it fails to", async () => {
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (path === "/me/preferences") throw new ApiError(500, "hub_internal_error", "Boom");
			return new Promise(() => {});
		});
		renderSettings("member", "/settings/preferences");
		expect(screen.getByText(messages.loading)).not.toBeNull();
		expect(screen.queryByRole("checkbox", { name: text.closeOnClickOutside })).toBeNull();
		await screen.findByText(messages.errors.hub_internal_error);
		expect(screen.queryByRole("checkbox", { name: text.closeOnClickOutside })).toBeNull();
	});

	it("saves a change at once, without a Save button", async () => {
		vi.mocked(api.patch).mockResolvedValue({ closeReportOnClickOutside: true });
		renderSettings("member", "/settings/preferences");
		const box = (await option()) as HTMLInputElement;
		fireEvent.click(box);
		await waitFor(() => expect(box.checked).toBe(true));
		expect(api.patch).toHaveBeenCalledWith("/me/preferences", { closeReportOnClickOutside: true });
		expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
	});

	it("turns the tips off, and shows the hidden ones again", async () => {
		vi.mocked(api.patch).mockResolvedValue({ closeReportOnClickOutside: false, showTips: false });
		vi.mocked(api.delete).mockResolvedValue(undefined);
		renderSettings("member", "/settings/preferences");
		const tips = (await screen.findByRole("checkbox", { name: text.showTips })) as HTMLInputElement;
		expect(tips.checked).toBe(true);

		fireEvent.click(tips);
		await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/me/preferences", { showTips: false }));
		fireEvent.click(screen.getByRole("button", { name: text.showHiddenTips }));

		expect(await screen.findByText(text.hiddenTipsShown)).not.toBeNull();
		expect(api.delete).toHaveBeenCalledWith("/me/tips");
	});

	it("puts the option back and says why when the hub refuses", async () => {
		vi.mocked(api.patch).mockRejectedValue(new ApiError(403, "hub_csrf_invalid", "No"));
		renderSettings("member", "/settings/preferences");
		const box = (await option()) as HTMLInputElement;
		await waitFor(() => expect(api.get).toHaveBeenCalledWith("/me/preferences"));
		fireEvent.click(box);
		await waitFor(() => expect(box.checked).toBe(false));
		expect(screen.getByRole("alert").textContent).toBe(messages.errors.hub_csrf_invalid);
	});
});

describe("TeamPage invitation links", () => {
	const invitation = {
		id: 7,
		email: "nora@example.com",
		role: "admin" as const,
		access: null,
		invitedBy: "Ada",
		createdAt: new Date().toISOString(),
		expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
	};

	it.each([
		[true, messages.team.linkEmailed("nora@example.com")],
		[false, messages.team.linkIntro("nora@example.com")],
	])("with emailed %s, says so and still offers the link to copy", async (emailed, intro) => {
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (path === "/users") return { users: [] };
			if (path === "/invitations") return { invitations: [invitation] };
			if (path === "/projects") return { projects: [] };
			return new Promise(() => {});
		});
		vi.mocked(api.post).mockResolvedValue({ invitation, link: "https://bugs.example.com/invitations/tok", emailed });
		renderSettings("admin", "/settings/team");

		fireEvent.click(await screen.findByRole("button", { name: messages.team.resendLabel("nora@example.com") }));

		const dialog = await screen.findByRole("dialog", { name: messages.team.linkTitle });
		expect(within(dialog).getByText(intro)).not.toBeNull();
		expect(within(dialog).getByRole("button", { name: messages.team.copyLink })).not.toBeNull();
	});
});

describe("PrivacySettingsPage", () => {
	it("shows keep forever as the default of done reports, with nothing to restore", async () => {
		renderSettings("admin", "/settings/privacy");
		const fields = messages.privacySettings.fields;
		await screen.findByRole("checkbox", { name: `Keep forever: ${fields.doneReportsKeptMonths.label}` });
		expect(screen.getByText("1-120 months · default keep forever")).not.toBeNull();
		expect(screen.getByText("1-3650 days · default as long as the report")).not.toBeNull();
		const restore = screen.queryAllByRole("button", { name: /^Restore the default/ });
		expect(restore).toEqual([]);

		fireEvent.click(screen.getByRole("checkbox", { name: `Keep forever: ${fields.doneReportsKeptMonths.label}` }));
		expect((screen.getByLabelText(fields.doneReportsKeptMonths.label) as HTMLInputElement).value).toBe("1");
		fireEvent.click(
			screen.getByRole("button", { name: messages.deliverySettings.restoreLabel(fields.doneReportsKeptMonths.label) }),
		);
		expect(
			(
				screen.getByRole("checkbox", {
					name: `Keep forever: ${fields.doneReportsKeptMonths.label}`,
				}) as HTMLInputElement
			).checked,
		).toBe(true);
	});

	it("saves only the retention values changed, keep forever as null", async () => {
		vi.mocked(api.patch).mockResolvedValue({
			...DEFAULT_PRIVACY_SETTINGS,
			doneReportsKeptMonths: 24,
			auditKeptDays: null,
		});
		renderSettings("admin", "/settings/privacy");
		const fields = messages.privacySettings.fields;
		const months = await screen.findByRole("checkbox", { name: `Keep forever: ${fields.doneReportsKeptMonths.label}` });
		fireEvent.click(months);
		fireEvent.change(screen.getByLabelText(fields.doneReportsKeptMonths.label), { target: { value: "24" } });
		fireEvent.click(screen.getByRole("checkbox", { name: `Keep forever: ${fields.auditKeptDays.label}` }));
		expect(
			screen.getByRole("checkbox", { name: `As long as the report: ${fields.screenshotsKeptDays.label}` }),
		).not.toBeNull();

		fireEvent.click(screen.getByRole("button", { name: messages.deliverySettings.save }));

		await screen.findByText(messages.deliverySettings.saved);
		expect(api.patch).toHaveBeenCalledWith("/settings/privacy", { doneReportsKeptMonths: 24, auditKeptDays: null });
	});
});

describe("BackupSettingsPage", () => {
	it("turns the daily backup off and keeps every daily backup", async () => {
		vi.mocked(api.patch).mockResolvedValue({ ...DEFAULT_BACKUP_SETTINGS, enabled: false, dailyKept: null });
		renderSettings("admin", "/settings/backups");
		fireEvent.click(await screen.findByRole("checkbox", { name: messages.backupSettings.enabled }));
		fireEvent.click(
			screen.getByRole("checkbox", { name: `Keep them all: ${messages.backupSettings.fields.dailyKept.label}` }),
		);

		fireEvent.click(screen.getByRole("button", { name: messages.deliverySettings.save }));

		await screen.findByText(messages.deliverySettings.saved);
		expect(api.patch).toHaveBeenCalledWith("/settings/backups", { enabled: false, dailyKept: null });
	});
});

describe("AuditSettingsPage", () => {
	it("lists the entries with who, what and the project, and how long they are kept", async () => {
		renderSettings("admin", "/settings/audit");
		const table = await screen.findByRole("table", { name: messages.audit.title });
		const rows = within(table).getAllByRole("row").slice(1);
		expect(rows.map((row) => row.textContent)).toEqual([
			expect.stringContaining("Mia (former member)Changed a roleNora: Member → Admin—"),
			expect.stringContaining("SystemApplied the retentionnothing removedShop (deleted)"),
		]);
		expect(await screen.findByText(messages.audit.kept(365))).not.toBeNull();
		expect(screen.getByRole("link", { name: messages.audit.changeRetention }).getAttribute("href")).toBe(
			"/settings/privacy",
		);
	});

	it("sends the filters of the address to the hub", async () => {
		renderSettings("admin", "/settings/audit?group=team&actor=system");
		await screen.findByRole("table", { name: messages.audit.title });
		expect(api.get).toHaveBeenCalledWith("/audit?group=team&actorId=system");
	});
});
