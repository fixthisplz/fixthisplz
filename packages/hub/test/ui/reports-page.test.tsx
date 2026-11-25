// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import type { Project } from "../../src/shared/projects.js";
import type { Priority, ReportSummary, Status } from "../../src/shared/reports.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { ReportsPage } from "../../src/ui/pages/ReportsPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

// Transforming react-aria (the filters' lazy DateRange) takes longer than a test waits, so it happens before them.
beforeAll(() => import("../../src/ui/DateField.js"));

const text = messages.reports;
const bulk = messages.reports.bulk;

const project = (id: number, reports: "read" | "write"): Project => ({
	id,
	name: `Shop ${id}`,
	color: "purple",
	createdAt: "2026-11-24T10:00:00.000Z",
	archivedAt: null,
	rights: { reports, settings: "none", notifications: "none" },
	key: null,
	masking: null,
});
const STATUSES: Status[] = [
	{ key: "new", label: null, color: "purple", position: 0, isDone: false, isLocked: true },
	{ key: "fixed", label: null, color: "green", position: 1, isDone: true, isLocked: false },
];
const PRIORITIES: Priority[] = [
	{ key: "normal", label: null, color: "grey", position: 0, isDefault: true },
	{ key: "high", label: null, color: "orange", position: 1, isDefault: false },
];
const report = (id: number, projectId: number): ReportSummary => ({
	id,
	projectId,
	number: id,
	excerpt: `Report ${id}`,
	pageUrl: "https://shop.example.com/cart",
	status: "new",
	priority: "normal",
	createdAt: "2026-11-24T10:00:00.000Z",
	hasScreenshot: false,
	assignee: null,
});
// Reports 1 to 3 in the writable project 1, report 4 in project 2, which the user only reads.
const REPORTS = [report(1, 1), report(2, 1), report(3, 1), report(4, 2)];
const ME: Me = { user: { id: "u1", name: "Ada", email: "ada@example.com", role: "member" }, csrfToken: "t" };

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path.startsWith("/reports?")) return { reports: REPORTS, nextCursor: null };
		if (path === "/projects/1/assignees")
			return {
				assignees: [
					{ id: "u1", name: "Ada" },
					{ id: "u2", name: "Bob" },
				],
			};
		if (path === "/projects/2/assignees") return { assignees: [{ id: "u1", name: "Ada" }] };
		throw new Error(`Unexpected GET ${path}`);
	});
	vi.mocked(api.post).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderPage(path = "/reports", projects = [project(1, "write"), project(2, "read")]) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
	});
	client.setQueryData(queryKeys.me, ME);
	client.setQueryData(queryKeys.projects, { projects });
	client.setQueryData(queryKeys.statuses, { statuses: STATUSES });
	client.setQueryData(queryKeys.priorities, { priorities: PRIORITIES });
	const router = createMemoryRouter([{ path: "/reports/:reportId?", element: <ReportsPage /> }], {
		initialEntries: [path],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return { router, client };
}

const rowBoxes = () => screen.queryAllByRole("checkbox", { name: /^Select report/ });

async function pick(label: string, option: string) {
	fireEvent.click(screen.getByRole("combobox", { name: label }));
	fireEvent.click(await screen.findByRole("option", { name: option }));
}

describe("ReportsPage search", () => {
	it("puts the search in the address after a pause, and the list asks the hub with it", async () => {
		const { router } = renderPage();
		const search = screen.getByRole("searchbox", { name: text.search });

		fireEvent.change(search, { target: { value: "pay" } });
		fireEvent.change(search, { target: { value: "pay butt" } });

		expect(router.state.location.search).toBe("");
		await waitFor(() => expect(router.state.location.search).toBe("?q=pay+butt"), { timeout: 3000 });
		await waitFor(() => expect(api.get).toHaveBeenCalledWith(expect.stringContaining("q=pay+butt")));
		expect(api.get).not.toHaveBeenCalledWith(expect.stringMatching(/q=pay(&|$)/));
	});

	it("searches at once on Enter, and shows the search of the address", async () => {
		const { router } = renderPage("/reports?q=cart");
		const search = screen.getByRole("searchbox", { name: text.search });
		expect((search as HTMLInputElement).value).toBe("cart");

		fireEvent.change(search, { target: { value: "coupon" } });
		fireEvent.submit(search.closest("form") as HTMLFormElement);

		expect(router.state.location.search).toBe("?q=coupon");
	});
});

describe("ReportsPage filters", () => {
	it("filters by assignee, with the people who can be assigned on the projects shown", async () => {
		const { router } = renderPage();

		await pick(text.assignee, "Bob");
		expect(router.state.location.search).toBe("?assignee=u2");
		await pick(text.assignee, text.unassigned);
		expect(router.state.location.search).toBe("?assignee=none");
	});

	it("names an assignee it cannot offer rather than showing any assignee", async () => {
		renderPage("/reports?assignee=u9");
		const filter = screen.getByRole("combobox", { name: text.assignee });

		await waitFor(() => expect(filter.textContent).toContain(text.otherAssignee));
		expect(filter.textContent).not.toContain(text.anyAssignee);
	});

	it("links the export to the CSV of the current filters and search", () => {
		renderPage("/reports?status=fixed&q=pay");
		const link = screen.getByRole("link", { name: text.exportCsv });
		const [path, query] = (link.getAttribute("href") ?? "").split("?");

		expect(path).toBe("/api/v1/reports.csv");
		expect(new URLSearchParams(query).getAll("status")).toEqual(["fixed"]);
		expect(new URLSearchParams(query).get("q")).toBe("pay");
		expect(link.hasAttribute("download")).toBe(true);
	});
});

describe("ReportsPage selection and bulk actions", () => {
	it("offers a box only on the reports the user may change, and selects all of them", async () => {
		renderPage();
		await screen.findByText("Report 4");

		expect(rowBoxes()).toHaveLength(3);
		fireEvent.click(screen.getByRole("checkbox", { name: bulk.selectAll(3) }));

		expect(rowBoxes().every((box) => (box as HTMLInputElement).checked)).toBe(true);
		expect(screen.getByText(bulk.selected(3))).not.toBeNull();
		fireEvent.click(screen.getByRole("checkbox", { name: bulk.selectAll(3) }));
		expect(rowBoxes().some((box) => (box as HTMLInputElement).checked)).toBe(false);
	});

	it("selects a range with Shift", async () => {
		renderPage();
		await screen.findByText("Report 4");
		const [first, , third] = rowBoxes();

		fireEvent.click(first as HTMLElement);
		fireEvent.click(third as HTMLElement, { shiftKey: true });

		expect(screen.getByText(bulk.selected(3))).not.toBeNull();
	});

	it("changes the status of the selected reports in one request, then clears the selection", async () => {
		renderPage();
		await screen.findByText("Report 4");
		const [first, second] = rowBoxes();
		fireEvent.click(first as HTMLElement);
		fireEvent.click(second as HTMLElement);

		await pick(bulk.status, messages.statuses.fixed as string);

		expect(api.post).toHaveBeenCalledWith("/reports/bulk", { ids: [1, 2], action: "status", value: "fixed" });
		await waitFor(() => expect(screen.getByText(bulk.changed(2))).not.toBeNull());
		expect(rowBoxes().some((box) => (box as HTMLInputElement).checked)).toBe(false);
	});

	it("assigns to someone who can be assigned on every selected project, or to nobody", async () => {
		renderPage();
		await screen.findByText("Report 4");
		fireEvent.click(rowBoxes()[0] as HTMLElement);

		await pick(bulk.assignee, "Bob");
		expect(api.post).toHaveBeenLastCalledWith("/reports/bulk", { ids: [1], action: "assignee", value: "u2" });
		await waitFor(() => expect(screen.getByText(bulk.changed(1))).not.toBeNull());

		fireEvent.click(rowBoxes()[0] as HTMLElement);
		await pick(bulk.assignee, bulk.nobody);
		expect(api.post).toHaveBeenLastCalledWith("/reports/bulk", { ids: [1], action: "assignee", value: null });
	});

	it("asks before deleting, and deletes only once confirmed", async () => {
		renderPage();
		await screen.findByText("Report 4");
		fireEvent.click(rowBoxes()[2] as HTMLElement);

		fireEvent.click(screen.getByRole("button", { name: bulk.delete }));
		const dialog = await screen.findByRole("dialog", { name: bulk.deleteTitle(1) });
		expect(api.post).not.toHaveBeenCalled();
		await act(async () => {
			fireEvent.click(within(dialog).getByRole("button", { name: bulk.deleteSubmit }));
		});

		expect(api.post).toHaveBeenCalledWith("/reports/bulk", { ids: [3], action: "delete" });
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("keeps the actions unusable until a report is selected", async () => {
		renderPage();
		await screen.findByText("Report 4");

		expect(screen.getByRole("button", { name: bulk.delete }).hasAttribute("disabled")).toBe(true);
		expect(screen.getByRole("combobox", { name: bulk.status }).hasAttribute("disabled")).toBe(true);
	});

	it("shows no box and no action to a user who only reads reports", async () => {
		renderPage("/reports", [project(1, "read"), project(2, "read")]);
		await screen.findByText("Report 4");

		expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
		expect(screen.queryByRole("button", { name: bulk.delete })).toBeNull();
	});

	it("drops the selection when the filters change, for good: going back does not bring it back", async () => {
		const { router } = renderPage();
		await screen.findByText("Report 4");
		fireEvent.click(rowBoxes()[0] as HTMLElement);

		await act(() => router.navigate("/reports?status=fixed"));
		expect(screen.getByText(bulk.selected(0))).not.toBeNull();
		await act(() => router.navigate(-1));

		await screen.findByText("Report 4");
		expect(screen.getByText(bulk.selected(0))).not.toBeNull();
		expect(rowBoxes().some((box) => (box as HTMLInputElement).checked)).toBe(false);
	});

	it("counts the new choice once rows are chosen after a change, not the change", async () => {
		renderPage();
		await screen.findByText("Report 4");
		fireEvent.click(rowBoxes()[0] as HTMLElement);
		fireEvent.click(rowBoxes()[1] as HTMLElement);
		await pick(bulk.status, messages.statuses.fixed as string);
		await screen.findByText(bulk.changed(2));

		fireEvent.click(rowBoxes()[2] as HTMLElement);

		expect(screen.getByText(bulk.selected(1))).not.toBeNull();
		expect(screen.queryByText(bulk.changed(2))).toBeNull();
	});

	it("drops a failed action's message once the choice changes", async () => {
		vi.mocked(api.post).mockRejectedValueOnce(new ApiError(403, "hub_forbidden", "No"));
		renderPage();
		await screen.findByText("Report 4");
		fireEvent.click(rowBoxes()[0] as HTMLElement);
		await pick(bulk.status, messages.statuses.fixed as string);
		await screen.findByText(messages.errors.hub_forbidden);

		fireEvent.click(rowBoxes()[1] as HTMLElement);

		expect(screen.queryByText(messages.errors.hub_forbidden)).toBeNull();
		expect(screen.getByText(bulk.selected(2))).not.toBeNull();
	});

	it("puts the focus on the count once the chosen reports are deleted", async () => {
		renderPage();
		await screen.findByText("Report 4");
		fireEvent.click(rowBoxes()[2] as HTMLElement);
		fireEvent.click(screen.getByRole("button", { name: bulk.delete }));
		const dialog = await screen.findByRole("dialog", { name: bulk.deleteTitle(1) });

		await act(async () => {
			fireEvent.click(within(dialog).getByRole("button", { name: bulk.deleteSubmit }));
		});

		await waitFor(() => expect(document.activeElement?.textContent).toBe(bulk.deleted(1)));
	});
});

describe("ReportsPage open report", () => {
	it("goes back to the list once the open report is deleted, and says so", async () => {
		const detail = {
			id: 1,
			projectId: 1,
			number: 1,
			createdAt: "2026-11-24T10:00:00.000Z",
			description: "Report 1",
			pageUrl: "https://shop.example.com/cart",
			context: { url: "https://shop.example.com/cart", console: [], network: [] },
			hasScreenshot: false,
			reporterEmail: null,
			reporterEmailUnreadable: false,
			status: "seen",
			priority: "normal",
			assigneeId: null,
			seenAt: null,
			statusChangedAt: null,
			doneAt: null,
		};
		const listed = vi.mocked(api.get).getMockImplementation();
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (path === "/reports/1") return detail;
			if (path === "/reports/1/activity") return { activity: [] };
			return listed?.(path);
		});
		const { router } = renderPage("/reports/1?status=new");
		vi.mocked(api.delete).mockResolvedValue(undefined);

		fireEvent.click(await screen.findByRole("button", { name: messages.report.delete }));
		const dialog = screen.getByRole("dialog", { name: messages.report.deleteTitle(1) });
		fireEvent.click(within(dialog).getByRole("button", { name: messages.report.deleteSubmit }));

		await waitFor(() => expect(router.state.location.pathname).toBe("/reports"));
		expect(router.state.location.search).toBe("?status=new");
		expect(screen.getByText(messages.report.deleted(1))).not.toBeNull();
		// Not the deleted report's row, which leaves the list once it is read again.
		await waitFor(() => expect(document.activeElement?.textContent).toBe(messages.report.deleted(1)));
	});
});
