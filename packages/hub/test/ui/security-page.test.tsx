// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HubApiKey } from "../../src/shared/api-keys.js";
import { DEFAULT_PASSWORD_SETTINGS, DEFAULT_SECURITY_SETTINGS } from "../../src/shared/settings-values.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { SecuritySettingsPage } from "../../src/ui/pages/SecuritySettingsPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const text = messages.securitySettings;
const KEY: HubApiKey = {
	id: 7,
	name: "Nightly export",
	prefix: "sk_abcd1234",
	readOnly: true,
	createdAt: "2026-11-20T10:00:00.000Z",
	expiresAt: null,
	lastUsedAt: null,
	owner: { id: "u2", name: "Mia Member" },
};

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/settings/security") return DEFAULT_SECURITY_SETTINGS;
		if (path === "/settings/passwords") return DEFAULT_PASSWORD_SETTINGS;
		if (path === "/api-keys") return { keys: [KEY] };
		return new Promise(() => {});
	});
	vi.mocked(api.delete).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderPage({ twoFactor = false } = {}) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, {
		user: { id: "u1", name: "Ada", email: "ada@example.com", role: "admin", language: "en", languageChoice: null },
		csrfToken: "t",
		hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
		twoFactor: { enabled: twoFactor, required: false },
		tips: { enabled: false },
	});
	const router = createMemoryRouter([{ path: "/settings/security", Component: SecuritySettingsPage }], {
		initialEntries: ["/settings/security"],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}

describe("API key limits", () => {
	it("shows each limit with its bounds and saves the changed ones, no limit as null", async () => {
		vi.mocked(api.patch).mockResolvedValue({
			...DEFAULT_SECURITY_SETTINGS,
			apiKeysPerPerson: 3,
			apiKeyMaxLifetimeDays: null,
		});
		renderPage();
		const region = await screen.findByRole("region", { name: text.apiKeysTitle });
		fireEvent.change(await within(region).findByLabelText(text.fields.apiKeysPerPerson.label), {
			target: { value: "3" },
		});
		expect(within(region).getByText("1-100 · default 10")).not.toBeNull();

		fireEvent.click(
			within(region).getByRole("checkbox", {
				name: messages.deliverySettings.noLimitOf(text.fields.apiKeyMaxLifetimeDays.label),
			}),
		);
		fireEvent.click(within(region).getByRole("button", { name: messages.deliverySettings.save }));

		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith("/settings/security", {
				apiKeysPerPerson: 3,
				apiKeyMaxLifetimeDays: null,
			}),
		);
	});
});

describe("Two-factor", () => {
	it("requires it of admins, only once one uses it, and saves its numbers within their bounds", async () => {
		vi.mocked(api.patch).mockResolvedValue({
			...DEFAULT_SECURITY_SETTINGS,
			requireTwoFactorForAdmins: true,
			twoFactorMaxFailedCodes: 8,
		});
		renderPage({ twoFactor: true });
		const region = await screen.findByRole("region", { name: text.twoFactorTitle });
		const require = (await within(region).findByRole("checkbox", { name: text.require })) as HTMLInputElement;
		expect(require.disabled).toBe(false);
		expect(within(region).getByText("3-20 · default 5")).not.toBeNull();

		fireEvent.click(require);
		fireEvent.change(within(region).getByLabelText(text.fields.twoFactorMaxFailedCodes.label), {
			target: { value: "8" },
		});
		fireEvent.click(within(region).getByRole("button", { name: messages.deliverySettings.save }));

		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith("/settings/security", {
				requireTwoFactorForAdmins: true,
				twoFactorMaxFailedCodes: 8,
			}),
		);
	});

	it("cannot be required by an admin without it", async () => {
		renderPage();
		const region = await screen.findByRole("region", { name: text.twoFactorTitle });

		const require = (await within(region).findByRole("checkbox", { name: text.require })) as HTMLInputElement;
		expect(require.disabled).toBe(true);
		expect(within(region).getByText(text.requireNeedsYours)).not.toBeNull();
	});
});

describe("Every API key", () => {
	it("lists each key with its owner, and revokes one once confirmed", async () => {
		renderPage();
		const table = await screen.findByRole("table", { name: text.keysLabel });
		expect(within(table).getByText("Nightly export")).not.toBeNull();
		expect(within(table).getByText("Mia Member")).not.toBeNull();
		expect(within(table).getByText("sk_abcd1234…")).not.toBeNull();
		expect(within(table).getByText(messages.apiKeys.readOnly)).not.toBeNull();

		fireEvent.click(within(table).getByRole("button", { name: messages.apiKeys.revokeLabel("Nightly export") }));
		const dialog = await screen.findByRole("dialog", { name: messages.apiKeys.revokeTitle });
		expect(within(dialog).getByText(text.revokeHint("Nightly export", "Mia Member"))).not.toBeNull();
		fireEvent.click(within(dialog).getByRole("button", { name: messages.apiKeys.revokeSubmit }));

		await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/api-keys/7"));
	});

	it("says when no one has a key", async () => {
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (path === "/settings/security") return DEFAULT_SECURITY_SETTINGS;
			if (path === "/settings/passwords") return DEFAULT_PASSWORD_SETTINGS;
			if (path === "/api-keys") return { keys: [] };
			return new Promise(() => {});
		});
		renderPage();

		expect(await screen.findByText(text.keysEmpty)).not.toBeNull();
	});
});

describe("Breached passwords", () => {
	it("shows the check off, says it calls an outside service, and turns it on with its timeout", async () => {
		vi.mocked(api.patch).mockResolvedValue({ breachedCheck: true, breachedTimeoutSeconds: 5 });
		renderPage();
		const check = (await screen.findByRole("checkbox", { name: text.breachedCheck })) as HTMLInputElement;
		expect(check.checked).toBe(false);
		expect(screen.getByText(text.passwordsIntro)).not.toBeNull();
		expect(text.passwordsIntro).toMatch(/outside service/);

		fireEvent.click(check);
		fireEvent.change(screen.getByLabelText(text.fields.breachedTimeoutSeconds.label), { target: { value: "5" } });
		fireEvent.click(
			within(screen.getByRole("region", { name: text.passwordsTitle })).getByRole("button", {
				name: messages.deliverySettings.save,
			}),
		);

		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith("/settings/passwords", { breachedCheck: true, breachedTimeoutSeconds: 5 }),
		);
	});
});
