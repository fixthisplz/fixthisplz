// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { PreferencesPage } from "../../src/ui/pages/PreferencesPage.js";
import { TeamPage } from "../../src/ui/pages/TeamPage.js";
import { queryKeys } from "../../src/ui/query-client.js";
import { SettingsIndex } from "../../src/ui/SettingsScreen.js";
import { Shell } from "../../src/ui/Shell.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), patch: vi.fn(), post: vi.fn() },
}));

const text = messages.preferences;
const person = (role: "admin" | "member"): Me => ({
	user: { id: "u1", name: "Ada", email: "ada@example.com", role },
	csrfToken: "t",
});

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/me/preferences") return { closeReportOnClickOutside: false };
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
	return router;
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

	it("gives an admin Team then Preferences", async () => {
		renderSettings("admin", "/settings/preferences");
		await option();
		expect(sections()).toEqual([messages.team.title, text.title]);
	});

	it("opens on Team for an admin and on Preferences for a member", async () => {
		const admin = renderSettings("admin", "/settings");
		await waitFor(() => expect(admin.state.location.pathname).toBe("/settings/team"));
		cleanup();
		const member = renderSettings("member", "/settings");
		await waitFor(() => expect(member.state.location.pathname).toBe("/settings/preferences"));
	});

	it("sends a member opening Team to Preferences", async () => {
		const router = renderSettings("member", "/settings/team");
		await waitFor(() => expect(router.state.location.pathname).toBe("/settings/preferences"));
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
