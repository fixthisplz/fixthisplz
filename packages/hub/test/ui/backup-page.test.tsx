// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackupList } from "../../src/shared/backups.js";
import { DEFAULT_BACKUP_SETTINGS } from "../../src/shared/settings-values.js";
import type { HubStatus } from "../../src/shared/status.js";
import { api } from "../../src/ui/api.js";
import { formatSize } from "../../src/ui/format.js";
import { messages } from "../../src/ui/messages.js";
import { BackupSettingsPage } from "../../src/ui/pages/BackupSettingsPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

const text = messages.backupSettings;
const DAILY = {
	name: "fixthisplz-2026-11-26.db",
	kind: "daily",
	at: "2026-11-26T03:00:02.000Z",
	sizeBytes: 5 * 1024 * 1024,
} as const;
const MANUAL = "fixthisplz-2026-11-26-101112-manual.db";
const LAST = { at: DAILY.at, result: "created", name: DAILY.name, error: null } as const;
const LIST: BackupList = {
	backups: [DAILY],
	last: LAST,
	nextAt: "2026-11-27T03:00:00.000Z",
	freeBytes: 20 * 1024 ** 3,
	lowDisk: false,
};
let list: BackupList;
let status: HubStatus;

beforeEach(() => {
	list = LIST;
	status = {
		version: "0.0.0",
		disk: { freeBytes: LIST.freeBytes, low: false },
		jobs: { dead: 0, oldestDueSeconds: null },
		backup: { last: LIST.last, nextAt: LIST.nextAt },
		rotation: { inProgress: false },
	};
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/settings/backups") return DEFAULT_BACKUP_SETTINGS;
		if (path === "/backups") return list;
		if (path === "/status") return status;
		return new Promise(() => {});
	});
	vi.mocked(api.post).mockResolvedValue({ name: MANUAL });
	vi.mocked(api.delete).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderPage() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, {
		user: { id: "u1", name: "Ada", email: "ada@example.com", role: "admin", language: "en", languageChoice: null },
		csrfToken: "t",
		hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
		twoFactor: { enabled: false, required: false },
		tips: { enabled: false },
	});
	const router = createMemoryRouter([{ path: "/settings/backups", Component: BackupSettingsPage }], {
		initialEntries: ["/settings/backups"],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}

describe("Settings → Backups", () => {
	it("shows the last backup, the next run and the free space, then the files", async () => {
		renderPage();

		expect(await screen.findByText(new RegExp(text.lastCreated("").trim()))).toBeTruthy();
		expect(screen.getByText(new RegExp(formatSize(LIST.freeBytes)))).toBeTruthy();
		const table = screen.getByRole("table", { name: text.filesTitle });
		const row = within(table).getByRole("row", { name: new RegExp(DAILY.name) });
		expect(within(row).getByText(text.kinds.daily)).toBeTruthy();
		expect(within(row).getByText(formatSize(DAILY.sizeBytes))).toBeTruthy();
		expect(
			within(row)
				.getByRole("link", { name: text.download(DAILY.name) })
				.getAttribute("href"),
		).toBe(`/api/v1/backups/${DAILY.name}`);
	});

	it("warns of low disk space and of a failed backup, with the dot on its section", async () => {
		list = { ...LIST, lowDisk: true, last: { ...LAST, result: "failed", error: "Not enough disk space" } };
		status = { ...status, disk: { freeBytes: 1, low: true } };
		renderPage();

		expect(await screen.findByText(text.lowDisk)).toBeTruthy();
		expect(screen.getByText(/Not enough disk space/)).toBeTruthy();
		const section = screen.getByRole("link", { name: new RegExp(`^${text.title}`) });
		expect(await within(section).findByText(messages.nav.needsAttention)).toBeTruthy();
	});

	it("says when the daily backup is off and when there is no file yet", async () => {
		list = { ...LIST, backups: [], last: null, nextAt: null };
		renderPage();

		expect(await screen.findByText(text.nextOff)).toBeTruthy();
		expect(screen.getByText(text.noneYet)).toBeTruthy();
		expect(screen.getByText(text.noFiles)).toBeTruthy();
	});

	it("backs up now, then reads the list until the new backup is in it", async () => {
		renderPage();
		fireEvent.click(await screen.findByRole("button", { name: text.backUpNow }));

		await waitFor(() => expect(api.post).toHaveBeenCalledWith("/backups"));
		expect(await screen.findByRole("button", { name: text.backingUp })).toBeTruthy();
		list = {
			...LIST,
			backups: [{ ...DAILY, name: MANUAL, kind: "manual" }, DAILY],
			last: { ...LAST, name: MANUAL },
		};
		expect(await screen.findByText(MANUAL, {}, { timeout: 5000 })).toBeTruthy();
		expect(await screen.findByRole("button", { name: text.backUpNow })).toBeTruthy();
	});

	it("reads the status again once the values are saved", async () => {
		vi.mocked(api.patch).mockImplementation(async () => {
			list = { ...LIST, nextAt: null, lowDisk: true };
			status = { ...status, disk: { freeBytes: LIST.freeBytes, low: true } };
			return { ...DEFAULT_BACKUP_SETTINGS, enabled: false };
		});
		renderPage();
		fireEvent.click(await screen.findByRole("checkbox", { name: text.enabled }));
		fireEvent.click(screen.getByRole("button", { name: messages.deliverySettings.save }));

		expect(await screen.findByText(text.nextOff)).toBeTruthy();
		expect(screen.getByText(text.lowDisk)).toBeTruthy();
		const section = screen.getByRole("link", { name: new RegExp(`^${text.title}`) });
		expect(await within(section).findByText(messages.nav.needsAttention)).toBeTruthy();
	});

	it("clears the warning dot once Back up now's backup is written", async () => {
		const failed = { ...LAST, result: "failed", error: "Not enough disk space" } as const;
		list = { ...LIST, last: failed };
		status = { ...status, backup: { last: failed, nextAt: LIST.nextAt } };
		renderPage();
		const section = screen.getByRole("link", { name: new RegExp(`^${text.title}`) });
		expect(await within(section).findByText(messages.nav.needsAttention)).toBeTruthy();
		fireEvent.click(await screen.findByRole("button", { name: text.backUpNow }));
		await waitFor(() => expect(api.post).toHaveBeenCalledWith("/backups"));
		await screen.findByRole("button", { name: text.backingUp });
		const written = { ...LAST, name: MANUAL };
		list = { ...LIST, backups: [{ ...DAILY, name: MANUAL, kind: "manual" }, DAILY], last: written };
		status = { ...status, backup: { last: written, nextAt: LIST.nextAt } };

		expect(await screen.findByText(MANUAL, {}, { timeout: 5000 })).toBeTruthy();
		await waitFor(() => expect(within(section).queryByText(messages.nav.needsAttention)).toBeNull());
	});

	it("deletes a backup once confirmed", async () => {
		renderPage();
		fireEvent.click(await screen.findByRole("button", { name: text.delete(DAILY.name) }));

		const dialog = await screen.findByRole("dialog", { name: text.deleteTitle });
		expect(within(dialog).getByText(new RegExp(DAILY.name))).toBeTruthy();
		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));

		await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`/backups/${DAILY.name}`));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("tells how to restore", async () => {
		renderPage();

		const restore = await screen.findByRole("heading", { name: text.restoreTitle });
		expect(restore).toBeTruthy();
		expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(text.restoreSteps.length);
	});
});
