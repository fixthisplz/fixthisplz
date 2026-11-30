// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import { api } from "../../src/ui/api.js";
import { Gate } from "../../src/ui/Gate.js";
import { messages } from "../../src/ui/messages.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), setCsrfToken: vi.fn() },
}));

const held = (required: boolean): Me => ({
	user: { id: "u1", name: "Ada", email: "ada@example.com", role: "admin", language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required },
	tips: { enabled: false },
});

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) =>
		path === "/me/two-factor" ? { enabled: false, required: true, recoveryCodesLeft: null } : new Promise(() => {}),
	);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderGate(me: Me) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.setup, { needed: false });
	client.setQueryData(queryKeys.me, me);
	const router = createMemoryRouter([{ Component: Gate, children: [{ path: "/inbox", element: <p>The inbox</p> }] }], {
		initialEntries: ["/inbox"],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}

describe("an admin held by the two-factor requirement", () => {
	it("sees only the full-screen setup, with Sign out, in place of every page", async () => {
		renderGate(held(true));

		expect(await screen.findByRole("heading", { name: messages.twoFactor.requiredTitle })).not.toBeNull();
		expect(screen.getByText(messages.twoFactor.requiredIntro)).not.toBeNull();
		expect(screen.getByRole("button", { name: messages.twoFactor.turnOn })).not.toBeNull();
		expect(screen.getByRole("button", { name: messages.twoFactor.signOut })).not.toBeNull();
		expect(screen.queryByText("The inbox")).toBeNull();
	});

	it("sees the pages once not held", async () => {
		renderGate(held(false));

		expect(await screen.findByText("The inbox")).not.toBeNull();
	});
});
