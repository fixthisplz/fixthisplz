// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiKey, OwnApiKeys } from "../../src/shared/api-keys.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { ProfilePage } from "../../src/ui/pages/ProfilePage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

const text = messages.apiKeys;
const KEY: ApiKey = {
	id: 4,
	name: "Nightly export",
	prefix: "sk_abcd1234",
	readOnly: true,
	createdAt: "2026-11-20T10:00:00.000Z",
	expiresAt: "2020-01-01T00:00:00.000Z",
	lastUsedAt: null,
};
const SECRET = `sk_abcd1234${"x".repeat(35)}`;
let answer: OwnApiKeys;

beforeEach(() => {
	answer = { keys: [KEY], limits: { keysPerPerson: 10, maxLifetimeDays: 365 } };
	vi.mocked(api.get).mockImplementation(async (path: string) => (path === "/me/keys" ? answer : new Promise(() => {})));
	vi.mocked(api.post).mockResolvedValue({ key: { ...KEY, id: 5, name: "CI" }, secret: SECRET });
	vi.mocked(api.delete).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderTopic() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, {
		user: { id: "u1", name: "Ada", email: "ada@example.com", role: "member", language: "en", languageChoice: null },
		csrfToken: "t",
		hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
		twoFactor: { enabled: false, required: false },
		tips: { enabled: false },
	});
	const router = createMemoryRouter([{ path: "/profile/:topic?", Component: ProfilePage }], {
		initialEntries: ["/profile/keys"],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}

describe("Profile → API keys", () => {
	it("lists one's keys, an expired one as such, and links to the API reference", async () => {
		renderTopic();
		const table = await screen.findByRole("table", { name: text.listLabel });

		expect(within(table).getByText("Nightly export")).not.toBeNull();
		expect(within(table).getByText(/^Expired on /)).not.toBeNull();
		expect(screen.getByRole("link", { name: text.docs }).getAttribute("href")).toBe("/api/docs");
	});

	it("says when one has no key", async () => {
		answer = { ...answer, keys: [] };
		renderTopic();

		expect(await screen.findByText(text.empty)).not.toBeNull();
	});

	it("creates a read-only key expiring in 90 days by default, then shows it once with a curl line", async () => {
		renderTopic();
		fireEvent.click(await screen.findByRole("button", { name: text.create }));
		const dialog = await screen.findByRole("dialog", { name: text.createTitle });
		expect(within(dialog).queryByRole("option", { name: text.expiryChoices.never })).toBeNull();

		fireEvent.change(within(dialog).getByLabelText(new RegExp(`^${text.name}`)), { target: { value: "CI" } });
		fireEvent.click(within(dialog).getByRole("checkbox", { name: text.readOnly }));
		fireEvent.change(within(dialog).getByLabelText(new RegExp(`^${text.password}`)), {
			target: { value: "correct horse battery" },
		});
		const before = Date.now();
		fireEvent.click(within(dialog).getByRole("button", { name: text.submit }));

		const shown = await screen.findByRole("dialog", { name: text.shownTitle });
		const body = vi.mocked(api.post).mock.calls[0]?.[1] as { expiresAt: string };
		expect(vi.mocked(api.post).mock.calls[0]?.[0]).toBe("/me/keys");
		expect(body).toMatchObject({ name: "CI", readOnly: true, password: "correct horse battery" });
		expect(Date.parse(body.expiresAt) - before).toBeGreaterThanOrEqual(90 * 86_400_000 - 1000);
		expect(within(shown).getByText(SECRET)).not.toBeNull();
		expect(within(shown).getByText(new RegExp(`curl .*Bearer ${SECRET}.*/api/v1/me`))).not.toBeNull();
	});

	it("offers never only while the hub sets no longest lifetime", async () => {
		answer = { ...answer, limits: { keysPerPerson: 10, maxLifetimeDays: null } };
		renderTopic();
		fireEvent.click(await screen.findByRole("button", { name: text.create }));
		const dialog = await screen.findByRole("dialog", { name: text.createTitle });

		fireEvent.click(within(dialog).getByRole("combobox", { name: text.expiry }));

		expect(within(dialog).getByRole("option", { name: text.expiryChoices.never })).not.toBeNull();
	});

	it("says one holds the most keys rather than offering to create another", async () => {
		answer = { ...answer, limits: { keysPerPerson: 1, maxLifetimeDays: 365 } };
		renderTopic();

		expect(await screen.findByText(text.limitReached(1))).not.toBeNull();
		expect(screen.queryByRole("button", { name: text.create })).toBeNull();
	});

	it("revokes a key once confirmed", async () => {
		renderTopic();
		fireEvent.click(await screen.findByRole("button", { name: text.revokeLabel("Nightly export") }));
		const dialog = await screen.findByRole("dialog", { name: text.revokeTitle });
		fireEvent.click(within(dialog).getByRole("button", { name: text.revokeSubmit }));

		await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/me/keys/4"));
	});
});
