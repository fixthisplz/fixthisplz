// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import type { HubStatus } from "../../src/shared/status.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { queryKeys } from "../../src/ui/query-client.js";
import { Shell } from "../../src/ui/Shell.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn() },
}));

const LAST = {
	at: "2026-11-26T03:00:00.000Z",
	result: "created",
	name: "fixthisplz-2026-11-26.db",
	error: null,
} as const;
const STATUS: HubStatus = {
	version: "0.0.0",
	disk: { freeBytes: 20 * 1024 ** 3, low: false },
	jobs: { dead: 0, oldestDueSeconds: null },
	backup: { last: LAST, nextAt: null },
	rotation: { inProgress: false },
};

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderShell(role: "admin" | "member", status: HubStatus) {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/status") return status;
		if (path === "/notifications/unread") return { count: 0 };
		if (path === "/reports/unread") return { count: 0 };
		return new Promise(() => {});
	});
	const me: Me = {
		user: { id: "u1", name: "Ada", email: "ada@example.com", role, language: "en", languageChoice: null },
		csrfToken: "t",
		hub: { name: "Acme bugs", notificationRefreshSeconds: 30 },
		twoFactor: { enabled: false, required: false },
		tips: { enabled: false },
	};
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, me);
	const router = createMemoryRouter([{ path: "/", Component: Shell, children: [{ index: true, element: null }] }]);
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}

const settingsLink = () => screen.getByRole("link", { name: new RegExp(`^${messages.nav.settings}`) });

describe("the warning dot", () => {
	it("shows on Settings for an admin while the last backup failed", async () => {
		renderShell("admin", {
			...STATUS,
			backup: { last: { ...LAST, result: "failed", error: "Not enough disk space" }, nextAt: null },
		});

		expect(await within(settingsLink()).findByText(messages.nav.needsAttention)).toBeTruthy();
	});

	it("shows on Settings for an admin while the free space is low", async () => {
		renderShell("admin", { ...STATUS, disk: { freeBytes: 1, low: true } });

		expect(await within(settingsLink()).findByText(messages.nav.needsAttention)).toBeTruthy();
	});

	it("is not shown while nothing needs attention", async () => {
		renderShell("admin", STATUS);

		await vi.waitFor(() => expect(api.get).toHaveBeenCalledWith("/status"));
		expect(within(settingsLink()).queryByText(messages.nav.needsAttention)).toBeNull();
	});

	it("is never asked for by a member", async () => {
		renderShell("member", { ...STATUS, disk: { freeBytes: 1, low: true } });

		await vi.waitFor(() => expect(api.get).toHaveBeenCalledWith("/reports/unread"));
		expect(api.get).not.toHaveBeenCalledWith("/status");
		expect(within(settingsLink()).queryByText(messages.nav.needsAttention)).toBeNull();
	});
});
