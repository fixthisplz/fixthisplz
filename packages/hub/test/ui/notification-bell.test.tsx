// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import type { HubNotification, HubNotificationPage } from "../../src/shared/hub-notifications.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { NotificationBell } from "../../src/ui/NotificationBell.js";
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
const item = (id: number, change: Partial<HubNotification> = {}): HubNotification => ({
	id,
	kind: "assigned",
	createdAt: new Date().toISOString(),
	readAt: null,
	actor: { id: "u-ada", name: "Ada" },
	project: { id: 4, name: "Shop", color: "orange" },
	reports: [{ id: 40 + id, number: id }],
	status: null,
	...change,
});
const PAGE: HubNotificationPage = {
	notifications: [item(12), item(11, { kind: "new_report", readAt: new Date().toISOString() })],
	next: null,
	unread: 1,
};

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/notifications/unread") return { count: 3 };
		if (path === "/notifications") return PAGE;
		throw new Error(`Unexpected ${path}`);
	});
	vi.mocked(api.post).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function Where() {
	const location = useLocation();
	return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}

function renderBell() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, ME);
	const router = createMemoryRouter(
		[
			{
				path: "*",
				element: (
					<>
						<NotificationBell />
						<button type="button">Outside</button>
						<Where />
					</>
				),
			},
		],
		{ initialEntries: ["/inbox"] },
	);
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}

const bell = () => screen.findByRole("button", { name: text.label(3) });
const panel = () => screen.findByRole("dialog", { name: text.title });

describe("NotificationBell", () => {
	it("shows the unread count, in its name for screen readers too", async () => {
		renderBell();

		const button = await bell();
		expect(button.textContent).toContain("3");
		expect(button.getAttribute("aria-expanded")).toBe("false");
		expect(api.get).toHaveBeenCalledWith("/notifications/unread");
	});

	it("opens a panel of the newest notifications, unread ones marked, closed by Escape with the focus back", async () => {
		renderBell();
		fireEvent.click(await bell());

		const shown = await panel();
		const rows = await within(shown).findAllByRole("link", { name: /Ada assigned you #12 · Shop|New report #11/ });
		expect(rows.map((row) => row.textContent)).toEqual([
			expect.stringContaining("Ada assigned you #12 · Shop"),
			expect.stringContaining("New report #11 · Shop"),
		]);
		expect(within(rows[0] as HTMLElement).getByText(text.unreadDot)).not.toBeNull();
		expect(within(rows[1] as HTMLElement).queryByText(text.unreadDot)).toBeNull();
		expect((await bell()).getAttribute("aria-expanded")).toBe("true");

		fireEvent.keyDown(shown, { key: "Escape" });
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(document.activeElement).toBe(await bell());
	});

	it("closes on a press outside", async () => {
		renderBell();
		fireEvent.click(await bell());
		await panel();

		fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));

		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("opens the report of a row and marks it read", async () => {
		renderBell();
		fireEvent.click(await bell());

		fireEvent.click(await within(await panel()).findByRole("link", { name: /Ada assigned you #12/ }));

		await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/reports/52"));
		expect(api.post).toHaveBeenCalledWith("/notifications/12/read");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("marks all as read, and leads to the full page", async () => {
		renderBell();
		fireEvent.click(await bell());
		const shown = await panel();

		fireEvent.click(within(shown).getByRole("button", { name: text.markAllRead }));
		await waitFor(() => expect(api.post).toHaveBeenCalledWith("/notifications/read-all"));

		fireEvent.click(within(shown).getByRole("link", { name: text.seeAll }));
		await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/notifications"));
	});

	it("opens a full-screen dialog on a phone", async () => {
		// happy-dom evaluates media queries against its viewport.
		const happyDOM = (window as unknown as { happyDOM: { setViewport(size: { width: number }): void } }).happyDOM;
		const width = window.innerWidth;
		happyDOM.setViewport({ width: 390 });
		try {
			renderBell();
			fireEvent.click(await bell());

			const shown = await panel();
			expect(shown.tagName).toBe("DIALOG");
			expect(shown.className).toContain("bell-dialog");
			expect(await within(shown).findByRole("link", { name: /Ada assigned you #12/ })).not.toBeNull();
		} finally {
			happyDOM.setViewport({ width });
		}
	});

	it("says when there is nothing yet", async () => {
		vi.mocked(api.get).mockImplementation(async (path: string) =>
			path === "/notifications/unread" ? { count: 0 } : { notifications: [], next: null, unread: 0 },
		);
		renderBell();

		fireEvent.click(await screen.findByRole("button", { name: text.label(0) }));

		expect(await within(await panel()).findByText(text.empty)).not.toBeNull();
	});
});
