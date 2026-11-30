// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import type { HubNotification } from "../../src/shared/hub-notifications.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { NotificationsPage } from "../../src/ui/pages/NotificationsPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn() },
}));

const text = messages.bell;
const ME: Me = {
	user: { id: "u-me", name: "Rob", email: "rob@example.com", role: "member", language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "Acme bugs", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required: false },
	tips: { enabled: false },
};
const item = (number: number, readAt: string | null = null): HubNotification => ({
	id: number,
	kind: "new_report",
	createdAt: new Date().toISOString(),
	readAt,
	actor: null,
	project: { id: 4, name: "Shop", color: "orange" },
	reports: [{ id: 100 + number, number }],
	status: null,
});

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/notifications/unread") return { count: 2 };
		if (path === "/notifications")
			return { notifications: [item(3), item(2, "2026-11-26T09:00:00.000Z")], next: "2", unread: 2 };
		if (path === "/notifications?cursor=2") return { notifications: [item(1)], next: null, unread: 2 };
		if (path === "/notifications?unread=true") return { notifications: [item(3)], next: null, unread: 2 };
		throw new Error(`Unexpected ${path}`);
	});
	vi.mocked(api.post).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderPage(path = "/notifications") {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, ME);
	const router = createMemoryRouter([{ path: "/notifications", Component: NotificationsPage }], {
		initialEntries: [path],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return router;
}

const rows = () => screen.findAllByRole("link", { name: /New report #/ });

describe("/notifications", () => {
	it("lists every notification, page after page", async () => {
		renderPage();

		expect(await screen.findByRole("heading", { level: 1, name: text.title })).not.toBeNull();
		expect((await rows()).map((row) => row.textContent)).toEqual([
			expect.stringContaining("#3"),
			expect.stringContaining("#2"),
		]);
		fireEvent.click(screen.getByRole("button", { name: text.showMore }));

		await waitFor(async () => expect(await rows()).toHaveLength(3));
		expect(screen.queryByRole("button", { name: text.showMore })).toBeNull();
	});

	it("shows the unread ones only with the Unread filter, kept in the address", async () => {
		const router = renderPage();

		fireEvent.click(await screen.findByRole("link", { name: text.unread }));

		await waitFor(() => expect(router.state.location.search).toBe("?unread=true"));
		await waitFor(async () => expect(await rows()).toHaveLength(1));
		expect(screen.getByRole("link", { name: text.unread }).getAttribute("aria-current")).toBe("page");
	});

	it("marks all as read", async () => {
		renderPage();

		const markAll = await screen.findByRole("button", { name: text.markAllRead });
		await waitFor(() => expect((markAll as HTMLButtonElement).disabled).toBe(false));
		fireEvent.click(markAll);

		await waitFor(() => expect(api.post).toHaveBeenCalledWith("/notifications/read-all"));
	});

	it("says when no notification is unread", async () => {
		vi.mocked(api.get).mockImplementation(async (path: string) =>
			path === "/notifications/unread" ? { count: 0 } : { notifications: [], next: null, unread: 0 },
		);
		renderPage("/notifications?unread=true");

		expect(await screen.findByText(text.emptyUnread)).not.toBeNull();
	});
});
