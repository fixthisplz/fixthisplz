// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReporterReport, ReporterSearchResult } from "../../src/shared/privacy.js";
import { DEFAULT_PASSWORD_SETTINGS, DEFAULT_PRIVACY_SETTINGS } from "../../src/shared/settings-values.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { PrivacySettingsPage } from "../../src/ui/pages/PrivacySettingsPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), postForBlob: vi.fn() },
}));

const text = messages.privacySettings;
const EMAIL = "claire@example.fr";
const report = (id: number, number: number, extra: Partial<ReporterReport> = {}): ReporterReport => ({
	id,
	projectId: 1,
	projectName: "Shop",
	number,
	createdAt: "2026-11-24T10:00:00.000Z",
	status: { key: "fixed", label: null },
	hasScreenshot: true,
	anonymised: false,
	...extra,
});
const FOUND: ReporterSearchResult = { reports: [report(7, 3), report(9, 5)], mentioned: [report(12, 8)] };
const PREVIEW = { doneReports: 2, screenshots: 0, reporterEmails: 1, closedInvitations: 0, auditEntries: 0 };

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/settings/privacy") return DEFAULT_PRIVACY_SETTINGS;
		if (path === "/settings/passwords") return DEFAULT_PASSWORD_SETTINGS;
		if (path === "/privacy/retention/preview") return PREVIEW;
		return new Promise(() => {});
	});
	vi.mocked(api.post).mockImplementation(async (path: string) => {
		if (path === "/privacy/reporter/search") return FOUND;
		if (path === "/privacy/reporter/erase") return { erased: 3 };
		return {};
	});
	vi.mocked(api.postForBlob).mockResolvedValue(new Blob(["PK"]));
	URL.createObjectURL = vi.fn(() => "blob:export");
	URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderPage() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, {
		user: { id: "u1", name: "Ada", email: "ada@example.com", role: "admin" },
		csrfToken: "t",
		hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	});
	const router = createMemoryRouter([{ path: "/settings/privacy", Component: PrivacySettingsPage }], {
		initialEntries: ["/settings/privacy"],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return { client, router };
}

async function find() {
	fireEvent.change(await screen.findByLabelText(text.reporterEmail), { target: { value: EMAIL } });
	fireEvent.click(screen.getByRole("button", { name: text.find }));
	await screen.findByRole("heading", { name: text.ownTitle(2) });
}

describe("Retention", () => {
	it("says what the next run removes, and applies it at once", async () => {
		renderPage();
		expect(await screen.findByText("The next run removes 2 done reports, 1 reporter e-mail.")).not.toBeNull();

		fireEvent.click(screen.getByRole("button", { name: text.applyNow }));

		await screen.findByText(text.applied);
		expect(api.post).toHaveBeenCalledWith("/privacy/retention/run");
	});

	it("says when the next run removes nothing", async () => {
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (path === "/settings/privacy") return DEFAULT_PRIVACY_SETTINGS;
			if (path === "/settings/passwords") return DEFAULT_PASSWORD_SETTINGS;
			if (path === "/privacy/retention/preview") {
				return { doneReports: 0, screenshots: 0, reporterEmails: 0, closedInvitations: 0, auditEntries: 0 };
			}
			return new Promise(() => {});
		});
		renderPage();
		expect(await screen.findByText(text.previewNothing)).not.toBeNull();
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

describe("Reporter requests", () => {
	it("finds by a POST body only: the address is in no URL and no query key", async () => {
		const { client, router } = renderPage();
		await find();

		expect(api.post).toHaveBeenCalledWith("/privacy/reporter/search", { email: EMAIL });
		expect(
			JSON.stringify(
				client
					.getQueryCache()
					.getAll()
					.map((query) => query.queryKey),
			),
		).not.toContain(EMAIL);
		expect(router.state.location.search).toBe("");
		const own = screen.getByRole("table", { name: text.ownTitle(2) });
		expect(within(own).getAllByRole("row")).toHaveLength(3);
		expect(within(own).getByText("#3 · Shop")).not.toBeNull();
		expect((screen.getByRole("checkbox", { name: text.include(8) }) as HTMLInputElement).checked).toBe(false);
		expect(screen.getByText(text.chosen(2))).not.toBeNull();
	});

	it("exports the reports found and those ticked, with the team notes when asked", async () => {
		renderPage();
		await find();
		fireEvent.click(screen.getByRole("checkbox", { name: text.include(8) }));
		fireEvent.click(screen.getByRole("checkbox", { name: text.includeNotes }));

		fireEvent.click(screen.getByRole("button", { name: text.export }));

		await waitFor(() =>
			expect(api.postForBlob).toHaveBeenCalledWith("/privacy/reporter/export", {
				email: EMAIL,
				reportIds: [7, 9, 12],
				includeNotes: true,
			}),
		);
		await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
	});

	it("erases once the number of reports is typed, in the mode chosen", async () => {
		renderPage();
		await find();
		fireEvent.click(screen.getByRole("checkbox", { name: text.include(8) }));
		fireEvent.click(screen.getByRole("button", { name: text.erase }));

		const dialog = await screen.findByRole("dialog", { name: text.eraseTitle(3) });
		const submit = within(dialog).getByRole("button", { name: text.eraseSubmit(3) }) as HTMLButtonElement;
		expect((within(dialog).getByRole("radio", { name: /^Delete/ }) as HTMLInputElement).checked).toBe(true);
		expect(submit.disabled).toBe(true);
		fireEvent.click(within(dialog).getByRole("radio", { name: /^Anonymise/ }));
		fireEvent.change(within(dialog).getByLabelText(text.confirm(3)), { target: { value: "2" } });
		expect(submit.disabled).toBe(true);
		fireEvent.change(within(dialog).getByLabelText(text.confirm(3)), { target: { value: "3" } });
		fireEvent.click(submit);

		await screen.findByText(text.erased(3));
		expect(api.post).toHaveBeenCalledWith("/privacy/reporter/erase", {
			email: EMAIL,
			reportIds: [7, 9, 12],
			mode: "anonymise",
		});
		expect(screen.queryByRole("table", { name: text.ownTitle(2) })).toBeNull();
	});

	it("says when the address left no report, without the actions that would have nothing to act on", async () => {
		vi.mocked(api.post).mockResolvedValue({ reports: [], mentioned: [] });
		renderPage();
		fireEvent.change(await screen.findByLabelText(text.reporterEmail), { target: { value: EMAIL } });
		fireEvent.click(screen.getByRole("button", { name: text.find }));
		expect(await screen.findByText(text.noOwn)).not.toBeNull();
		expect(screen.queryByRole("button", { name: text.export })).toBeNull();
		expect(screen.queryByRole("button", { name: text.erase })).toBeNull();
		expect(screen.queryByRole("checkbox", { name: text.includeNotes })).toBeNull();
	});
});
