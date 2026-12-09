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
const menu = messages.reports.menu;

const project = (id: number, reports: "read" | "write"): Project => ({
	id,
	name: `Shop ${id}`,
	color: "purple",
	createdAt: "2026-11-24T10:00:00.000Z",
	archivedAt: null,
	rights: { reports, settings: "none", notifications: "none" },
	key: null,
	masking: null,
	widgetDisplay: null,
});
const STATUSES: Status[] = [
	{
		projectId: 1,
		key: "new",
		label: null,
		color: "purple",
		position: 0,
		isDone: false,
		isLocked: true,
		isResolved: false,
	},
	{
		projectId: 1,
		key: "fixed",
		label: null,
		color: "green",
		position: 1,
		isDone: true,
		isLocked: false,
		isResolved: false,
	},
];
const STATUSES_2: Status[] = STATUSES.map((status) => ({ ...status, projectId: 2 }));
const PRIORITIES: Priority[] = [
	{ projectId: 1, key: "normal", label: null, color: "grey", position: 0, isDefault: true },
	{ projectId: 1, key: "high", label: null, color: "orange", position: 1, isDefault: false },
	{ projectId: 2, key: "normal", label: null, color: "grey", position: 0, isDefault: true },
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
const ME: Me = {
	user: { id: "u1", name: "Ada", email: "ada@example.com", role: "member", language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required: false },
	tips: { enabled: false },
};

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
	client.setQueryData(queryKeys.statuses, { statuses: [...STATUSES, ...STATUSES_2] });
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

		fireEvent.click(screen.getByRole("combobox", { name: text.assignee }));
		await screen.findByRole("option", { name: "Bob" });
		expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
			text.anyAssignee,
			text.unassigned,
			"Ada",
			"Bob",
		]);
		fireEvent.click(screen.getByRole("option", { name: "Bob" }));
		expect(router.state.location.search).toBe("?assignee=u2");
		await pick(text.assignee, text.unassigned);
		expect(router.state.location.search).toBe("?assignee=none");
	});

	it("names an assignee it cannot offer rather than showing any assignee", async () => {
		renderPage("/reports?assignee=u9");
		const filter = screen.getByRole("combobox", { name: text.assignee });

		await waitFor(() => expect((filter as HTMLInputElement).value).toBe(text.otherAssignee));
	});

	it("offers every project's statuses, named after their project, without a project filter", async () => {
		const { router } = renderPage();

		await pick(messages.reportList.statusFilter, "Shop 2 - Fixed");
		expect(router.state.location.search).toBe("?status=2%3Afixed");
		expect(screen.getByRole("button", { name: text.removeStatus("Shop 2 - Fixed") })).not.toBeNull();
		await pick(text.priority, "Shop 1 - High");
		expect(router.state.location.search).toBe("?status=2%3Afixed&priority=1%3Ahigh");
	});

	it("offers the filtered project's statuses as chips and its priorities as a plain list", async () => {
		const { router } = renderPage("/reports?project=1");
		const chips = within(screen.getByRole("group", { name: messages.reportList.statusFilter }));

		fireEvent.click(chips.getByRole("button", { name: messages.statuses.fixed }));
		expect(router.state.location.search).toBe("?project=1&status=fixed");
		const priority = screen.getByRole("combobox", { name: text.priority });
		expect(priority.tagName).toBe("BUTTON");
		fireEvent.click(priority);
		expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
			text.anyPriority,
			"Normal",
			"High",
		]);
	});

	it("keeps the chosen project's statuses when a project is picked, and drops the others", async () => {
		const { router } = renderPage("/reports?status=1%3Afixed&status=2%3Anew");

		await pick(messages.reportList.project, "Shop 1");
		expect(router.state.location.search).toBe("?project=1&status=fixed");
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

describe("ReportsPage rows", () => {
	it("gives each row's project name in full as its title, since a narrow row cuts a long one short", async () => {
		renderPage();
		await screen.findByText("Report 4");

		expect(screen.getAllByTitle("Shop 1")).toHaveLength(3);
		expect(screen.getAllByTitle("Shop 2")).toHaveLength(1);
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
		renderPage("/reports?project=1");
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
		renderPage("/reports?project=1");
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

	it("shows the actions only once a report is selected", async () => {
		renderPage("/reports?project=1");
		await screen.findByText("Report 4");

		expect(screen.queryByRole("button", { name: bulk.delete })).toBeNull();
		expect(screen.queryByRole("combobox", { name: bulk.status })).toBeNull();
		fireEvent.click(rowBoxes()[0] as HTMLElement);
		for (const name of [bulk.status, bulk.priority, bulk.assignee]) {
			expect(screen.getByRole("combobox", { name })).not.toBeNull();
		}
		expect(screen.getByRole("button", { name: bulk.delete })).not.toBeNull();
	});

	it("offers only Delete without a project filter", async () => {
		renderPage();
		await screen.findByText("Report 4");
		fireEvent.click(rowBoxes()[0] as HTMLElement);

		expect(screen.getByRole("button", { name: bulk.delete })).not.toBeNull();
		for (const name of [bulk.status, bulk.priority, bulk.assignee]) {
			expect(screen.queryByRole("combobox", { name })).toBeNull();
		}
	});

	it("offers to filter to one writable project from the bar, keeping its chosen reports and unchecking the others", async () => {
		const { router } = renderPage("/reports", [project(1, "write"), project(2, "write"), project(3, "read")]);
		await screen.findByText("Report 4");
		fireEvent.click(rowBoxes()[0] as HTMLElement);
		fireEvent.click(rowBoxes()[3] as HTMLElement);

		const picker = screen.getByRole("combobox", { name: bulk.projectLabel });
		const described = (picker.getAttribute("aria-describedby") ?? "").split(" ");
		expect(described.map((id) => document.getElementById(id)?.textContent)).toContain(bulk.projectHint);
		fireEvent.click(picker);
		expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Shop 1", "Shop 2"]);
		fireEvent.click(screen.getByRole("option", { name: "Shop 1" }));

		await waitFor(() => expect(router.state.location.search).toBe("?project=1"));
		await screen.findByText("Report 4");
		expect(screen.getByRole("combobox", { name: bulk.status })).not.toBeNull();
		expect((screen.getByRole("checkbox", { name: bulk.selectReport(1) }) as HTMLInputElement).checked).toBe(true);
		expect((screen.getByRole("checkbox", { name: bulk.selectReport(4) }) as HTMLInputElement).checked).toBe(false);
		const count = screen.getByText(bulk.narrowed("Shop 1", 1, 1));
		expect(document.activeElement).toBe(count);
		expect(screen.queryByRole("combobox", { name: bulk.projectLabel })).toBeNull();

		await act(() => router.navigate(-1));
		await waitFor(() => expect(router.state.location.search).toBe(""));
	});

	it("offers no project choice in the bar once a project is filtered", async () => {
		renderPage("/reports?project=1");
		await screen.findByText("Report 4");
		fireEvent.click(rowBoxes()[0] as HTMLElement);
		expect(screen.queryByRole("combobox", { name: bulk.projectLabel })).toBeNull();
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
		expect(screen.queryByText(bulk.selected(1))).toBeNull();
		await act(() => router.navigate(-1));

		await screen.findByText("Report 4");
		expect(screen.queryByText(bulk.selected(1))).toBeNull();
		expect(rowBoxes().some((box) => (box as HTMLInputElement).checked)).toBe(false);
	});

	it("counts the new choice once rows are chosen after a change, not the change", async () => {
		renderPage("/reports?project=1");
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
		renderPage("/reports?project=1");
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
			status: "seen",
			priority: "normal",
			assigneeId: null,
			seenAt: null,
			statusChangedAt: null,
			doneAt: null,
			screenshotRemovedAt: null,
			reporterEmailRemovedAt: null,
			anonymisedAt: null,
			screenshotMissing: false,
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

describe("ReportsPage rows", () => {
	it("puts the number before the title, and a menu only on the reports the user may change", async () => {
		renderPage();
		const title = await screen.findByText("Report 4");

		expect(title.previousElementSibling?.textContent).toBe("#4");
		expect(screen.getAllByRole("button", { name: /^Actions for report/ })).toHaveLength(3);
		expect(screen.queryByRole("button", { name: menu.open(4) })).toBeNull();
	});

	it("changes one report's status from its menu, in one request", async () => {
		vi.mocked(api.patch).mockResolvedValue({});
		renderPage();
		await screen.findByText("Report 4");

		fireEvent.click(screen.getByRole("button", { name: menu.open(1) }));
		await pick(bulk.status, messages.statuses.fixed as string);

		expect(api.patch).toHaveBeenCalledTimes(1);
		expect(api.patch).toHaveBeenCalledWith("/reports/1", { status: "fixed" });
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: menu.open(1) })));
		expect(screen.queryByRole("group", { name: menu.label(1) })).toBeNull();
	});

	it("hands the focus to the next row when a change from a row's menu takes it out of the list", async () => {
		let reports = REPORTS;
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (path.startsWith("/reports?")) return { reports, nextCursor: null };
			throw new Error(`Unexpected GET ${path}`);
		});
		vi.mocked(api.patch).mockImplementation(async () => {
			reports = REPORTS.filter(({ id }) => id !== 1);
			return {};
		});
		renderPage("/reports?project=1&status=new");
		await screen.findByText("Report 1");

		fireEvent.click(screen.getByRole("button", { name: menu.open(1) }));
		await pick(bulk.status, messages.statuses.fixed as string);

		await waitFor(() => expect(screen.queryByText("Report 1")).toBeNull());
		expect(document.activeElement).toBe(screen.getByRole("link", { name: /^#2 Report 2\b/ }));
	});

	it("deletes one report from its menu once confirmed, and says so", async () => {
		vi.mocked(api.delete).mockResolvedValue(undefined);
		renderPage();
		await screen.findByText("Report 4");

		fireEvent.click(screen.getByRole("button", { name: menu.open(2) }));
		fireEvent.click(screen.getByRole("button", { name: bulk.delete }));
		const dialog = await screen.findByRole("dialog", { name: bulk.deleteTitle(1) });
		expect(api.delete).not.toHaveBeenCalled();
		await act(async () => {
			fireEvent.click(within(dialog).getByRole("button", { name: bulk.deleteSubmit }));
		});

		expect(api.delete).toHaveBeenCalledWith("/reports/2");
		await waitFor(() => expect(document.activeElement?.textContent).toBe(messages.report.deleted(2)));
	});

	it("closes the menu with Escape, the focus back on its button, but not when Escape closes a list in it", async () => {
		renderPage();
		await screen.findByText("Report 4");
		const button = screen.getByRole("button", { name: menu.open(1) });
		fireEvent.click(button);
		const status = screen.getByRole("combobox", { name: bulk.status });

		fireEvent.keyDown(status, { key: "ArrowDown" });
		fireEvent.keyDown(status, { key: "Escape" });
		expect(screen.getByRole("group", { name: menu.label(1) })).not.toBeNull();
		fireEvent.keyDown(status, { key: "Escape" });

		expect(screen.queryByRole("group", { name: menu.label(1) })).toBeNull();
		expect(document.activeElement).toBe(button);
	});

	it("closes the menu on a click outside it", async () => {
		renderPage();
		await screen.findByText("Report 4");
		fireEvent.click(screen.getByRole("button", { name: menu.open(1) }));

		fireEvent.pointerDown(document.body);

		expect(screen.queryByRole("group", { name: menu.label(1) })).toBeNull();
	});

	it("offers only the report's own project's assignees in its menu", async () => {
		renderPage();
		await screen.findByText("Report 4");
		fireEvent.click(screen.getByRole("button", { name: menu.open(1) }));
		fireEvent.click(screen.getByRole("combobox", { name: menu.assign(1) }));

		await screen.findByRole("option", { name: "Bob" });
		expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([bulk.nobody, "Ada", "Bob"]);
	});
});
