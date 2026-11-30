// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TeamUser } from "../../src/shared/team.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { TeamPage } from "../../src/ui/pages/TeamPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const text = messages.team;
const person = (id: string, name: string, twoFactor: boolean): TeamUser => ({
	id,
	name,
	email: `${id}@example.com`,
	role: "admin",
	access: null,
	twoFactor,
	createdAt: "2026-11-20T10:00:00.000Z",
});

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/users") return { users: [person("u1", "Ada", false), person("u2", "Nora", true)] };
		if (path === "/invitations") return { invitations: [] };
		if (path === "/projects") return { projects: [] };
		return new Promise(() => {});
	});
	vi.mocked(api.delete).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderTeam() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, {
		user: { id: "u1", name: "Ada", email: "u1@example.com", role: "admin", language: "en", languageChoice: null },
		csrfToken: "t",
		hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
		twoFactor: { enabled: false, required: false },
		tips: { enabled: false },
	});
	const router = createMemoryRouter([{ path: "/settings/team", Component: TeamPage }], {
		initialEntries: ["/settings/team"],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}

describe("the team's two-factor", () => {
	it("marks who uses it, and turns it off for someone once confirmed", async () => {
		renderTeam();
		const nora = (await screen.findByText("Nora")).closest("tr") as HTMLElement;
		const ada = screen.getByText("Ada").closest("tr") as HTMLElement;
		expect(within(nora).getByText(text.twoFactorTag)).not.toBeNull();
		expect(within(ada).queryByText(text.twoFactorTag)).toBeNull();

		fireEvent.click(within(nora).getByRole("button", { name: text.editLabel("Nora") }));
		const dialog = await screen.findByRole("dialog", { name: text.editTitle("Nora") });
		expect(within(dialog).getByText(text.twoFactorOn("Nora"))).not.toBeNull();
		fireEvent.click(within(dialog).getByRole("button", { name: text.turnOffTwoFactor }));
		const confirm = await screen.findByRole("dialog", { name: text.turnOffTwoFactorTitle("Nora") });
		expect(within(confirm).getByText(text.turnOffTwoFactorBody("Nora"))).not.toBeNull();
		fireEvent.click(within(confirm).getByRole("button", { name: text.turnOffTwoFactor }));

		await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/users/u2/two-factor"));
		expect(await screen.findByText(text.twoFactorTurnedOff("Nora"))).not.toBeNull();
	});
});
