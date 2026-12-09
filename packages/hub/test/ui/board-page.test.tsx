// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import type { Project } from "../../src/shared/projects.js";
import type { Priority, ReportSummary, Status } from "../../src/shared/reports.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { BoardPage } from "../../src/ui/pages/BoardPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

// Transforming react-aria (the filters' lazy DateRange) takes longer than a test waits, so it happens before them.
beforeAll(() => import("../../src/ui/DateField.js"));

const text = messages.board;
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
const status = (projectId: number, key: string, position: number, fields: Partial<Status> = {}): Status => ({
	projectId,
	key,
	label: null,
	color: "purple",
	position,
	isDone: false,
	isLocked: false,
	isResolved: false,
	...fields,
});
// Given out of order: the board follows their positions. Project 2 has its own list.
const STATUSES: Status[] = [
	status(1, "fixed", 2, { color: "green", isDone: true, isResolved: true }),
	status(1, "new", 0, { isLocked: true }),
	status(1, "confirmed", 1, { label: "Accepted", color: "orange" }),
	status(2, "new", 0, { isLocked: true }),
	status(2, "waiting", 1, { label: "Waiting" }),
];
const PRIORITIES: Priority[] = [
	{ projectId: 1, key: "normal", label: null, color: "grey", position: 0, isDefault: true },
	{ projectId: 1, key: "high", label: null, color: "orange", position: 1, isDefault: false },
	{ projectId: 2, key: "normal", label: null, color: "grey", position: 0, isDefault: true },
];
const report = (id: number, projectId: number, status: string, extra: Partial<ReportSummary> = {}): ReportSummary => ({
	id,
	projectId,
	number: id,
	excerpt: `Report ${id}`,
	pageUrl: "https://shop.example.com/cart",
	status,
	priority: "normal",
	createdAt: "2026-11-24T10:00:00.000Z",
	hasScreenshot: false,
	assignee: null,
	...extra,
});
const ME: Me = {
	user: { id: "u1", name: "Ada", email: "ada@example.com", role: "member", language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required: false },
	tips: { enabled: false },
};

/** The hub's reports, which PATCH changes, so that reading a column again gives what the hub holds. */
let stored: ReportSummary[] = [];

/** What `PUT /reports/{id}/position` does to `stored`: the status if given, then the place right after `after`. */
function place(path: string, body: unknown): void {
	const id = Number(path.split("/")[2]);
	const { after, status } = body as { after: number | null; status?: string };
	const moved = stored.filter((row) => row.id === id).map((row) => ({ ...row, status: status ?? row.status }));
	const others = stored.filter((row) => row.id !== id);
	const at = after === null ? 0 : others.findIndex((row) => row.id === after) + 1;
	stored = others.toSpliced(at, 0, ...moved);
}

beforeEach(() => {
	stored = [
		report(1, 1, "new", { priority: "high", assignee: { id: "u2", name: "Inès Nord" } }),
		report(2, 1, "new"),
		report(4, 1, "confirmed"),
		report(3, 2, "new"),
	];
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		const query = new URL(path, "http://hub").searchParams;
		if (path.startsWith("/reports?")) {
			const reports = stored.filter(
				(row) =>
					query.getAll("status").includes(row.status) &&
					(!query.has("project") || row.projectId === Number(query.get("project"))),
			);
			return { reports, nextCursor: null };
		}
		if (path.endsWith("/assignees")) return { assignees: [{ id: "u2", name: "Inès Nord" }] };
		throw new Error(`Unexpected GET ${path}`);
	});
	vi.mocked(api.patch).mockImplementation(async (path: string, body) => {
		const id = Number(path.split("/").at(-1));
		const { status } = body as { status: string };
		stored = stored.map((row) => (row.id === id ? { ...row, status } : row));
		return {};
	});
	vi.mocked(api.put).mockImplementation(async (path: string, body) => {
		place(path, body);
	});
	vi.mocked(api.post).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderBoard(path = "/board?project=1", projects = [project(1, "write"), project(2, "read")]) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
	});
	client.setQueryData(queryKeys.me, ME);
	client.setQueryData(queryKeys.projects, { projects });
	client.setQueryData(queryKeys.statuses, { statuses: STATUSES });
	client.setQueryData(queryKeys.priorities, { priorities: PRIORITIES });
	const router = createMemoryRouter(
		[
			{ path: "/board/:reportId?", element: <BoardPage /> },
			{ path: "/reports/:reportId?", element: <p>List</p> },
		],
		{ initialEntries: [path] },
	);
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return { router, client };
}

const column = (name: string) => screen.getByRole("region", { name });
const card = (number: number) => screen.getByRole("link", { name: new RegExp(`^#${number} Report ${number}\\b`) });
const cards = (name: string) => within(column(name)).queryAllByRole("link");
const live = () => document.querySelector("[aria-live=assertive]") as HTMLElement;
const columnNames = () => Array.from(document.querySelectorAll("section.col"), (col) => col.getAttribute("aria-label"));
const columnCalls = () =>
	vi
		.mocked(api.get)
		.mock.calls.map(([path]) => path)
		.filter((path) => path.startsWith("/reports?"));

async function pick(label: string, option: string) {
	fireEvent.click(screen.getByRole("combobox", { name: label }));
	fireEvent.click(await screen.findByRole("option", { name: option }));
}

describe("BoardPage project", () => {
	it("asks for a project before showing any column, and shows its columns once picked", async () => {
		const { router } = renderBoard("/board");

		expect(screen.getByText(text.pickProject)).not.toBeNull();
		expect(screen.queryAllByRole("region")).toHaveLength(0);
		const picker = screen.getByRole("combobox", { name: text.projectLabel });
		fireEvent.change(picker, { target: { value: "Shop 2" } });
		fireEvent.keyDown(picker, { key: "Enter" });

		await waitFor(() => expect(router.state.location.search).toBe("?project=2"));
		const regions = await screen.findAllByRole("region");
		expect(regions.map((region) => region.getAttribute("aria-label"))).toEqual(["New", "Waiting"]);
		expect(columnCalls()).toHaveLength(2);
	});

	it("shows one column per status of the project, in position order, each with its cards", async () => {
		renderBoard();

		await screen.findAllByRole("region", { name: "New" });
		expect(columnNames()).toEqual(["New", "Accepted", "Fixed"]);
		await waitFor(() => expect(cards("New")).toHaveLength(2));
		expect(cards("Accepted")[0]?.textContent).toContain("Report 4");
		expect(cards("Fixed")).toHaveLength(0);
		expect(within(column("Fixed")).getByText(text.emptyColumn)).toBeDefined();
		expect(columnCalls()).toContain("/reports?sort=board&project=1&status=fixed");
	});
});

describe("BoardPage filters", () => {
	it("applies the list's filters but the statuses, and keeps them all for the list", async () => {
		renderBoard("/board?project=1&status=fixed&priority=high&assignee=u2&q=pay&sort=oldest");

		await waitFor(() =>
			expect(columnCalls()).toContain("/reports?sort=board&project=1&status=new&priority=high&q=pay&assignee=u2"),
		);
		expect(columnCalls().every((path) => !path.includes("oldest"))).toBe(true);
		expect(screen.queryByRole("group", { name: messages.reportList.statusFilter })).toBeNull();
		expect(screen.getByRole("combobox", { name: messages.reports.priority })).not.toBeNull();
		expect(screen.getByRole("searchbox", { name: messages.reports.search })).not.toBeNull();
		expect(document.querySelector(".date-range")).not.toBeNull();
		const list = screen.getByRole("link", { name: messages.reports.views.list });
		expect(list.getAttribute("href")).toBe(
			"/reports?project=1&status=fixed&priority=high&q=pay&assignee=u2&sort=oldest",
		);
	});

	it("filters by priority among the project's own", async () => {
		const { router } = renderBoard();
		await waitFor(() => expect(cards("New")).toHaveLength(2));

		await pick(messages.reports.priority, "High");

		await waitFor(() => expect(router.state.location.search).toBe("?project=1&priority=high"));
	});
});

describe("BoardPage cards", () => {
	it("shows a card's number before its title, its priority and assignee, and opens the report like the list", async () => {
		renderBoard();

		const first = await waitFor(() => card(1));
		const title = within(first).getByText("Report 1");
		expect(title.previousElementSibling?.textContent).toBe("#1");
		expect(first.textContent).toContain("High");
		expect(within(first).getByText(text.assignedTo("Inès Nord"))).toBeDefined();
		expect(first.getAttribute("href")).toBe("/board/1?project=1");
	});

	it("has a ⋮ menu changing one card's status", async () => {
		renderBoard();
		await waitFor(() => card(1));

		fireEvent.click(screen.getByRole("button", { name: menu.open(1) }));
		await pick(bulk.status, "Accepted");

		expect(api.patch).toHaveBeenCalledWith("/reports/1", { status: "confirmed" });
	});

	it("keeps the focus on the board and says where a card went once its ⋮ menu moved it", async () => {
		renderBoard();
		await waitFor(() => card(1));

		fireEvent.click(screen.getByRole("button", { name: menu.open(1) }));
		await pick(bulk.status, "Accepted");

		await waitFor(() => expect(within(column("Accepted")).queryByRole("link", { name: /^#1 / })).not.toBeNull());
		expect(document.activeElement).toBe(within(column("New")).getByRole("heading"));
		expect(live().textContent).toBe(text.moved(1, "Accepted"));
	});

	it("offers neither box nor menu on a project the user only reads", async () => {
		renderBoard("/board?project=2");
		await waitFor(() => card(3));

		expect(screen.queryByRole("button", { name: menu.open(3) })).toBeNull();
		expect(screen.queryByRole("checkbox", { name: bulk.selectReport(3) })).toBeNull();
		expect(screen.queryByRole("region", { name: bulk.label })).toBeNull();
	});

	it("selects cards for the bulk bar, which then changes their priority", async () => {
		renderBoard();
		await waitFor(() => expect(cards("Accepted")).toHaveLength(1));
		expect(screen.queryByRole("combobox", { name: bulk.status })).toBeNull();

		fireEvent.click(screen.getByRole("checkbox", { name: bulk.selectReport(1) }));
		fireEvent.click(screen.getByRole("checkbox", { name: bulk.selectReport(4) }));
		expect(screen.getByText(bulk.selected(2))).not.toBeNull();
		await pick(bulk.priority, "High");

		expect(api.post).toHaveBeenCalledWith("/reports/bulk", { ids: [1, 4], action: "priority", value: "high" });
	});

	it("selects every card shown at once", async () => {
		renderBoard();
		await waitFor(() => expect(cards("Accepted")).toHaveLength(1));

		fireEvent.click(screen.getByRole("checkbox", { name: bulk.selectAll(3) }));

		expect(screen.getByText(bulk.selected(3))).not.toBeNull();
	});

	it("shows 50 cards a column, then more on demand", async () => {
		const firstPage = Array.from({ length: 50 }, (_, index) => report(100 + index, 1, "new"));
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (!path.includes("status=new")) return { reports: [], nextCursor: null };
			return path.includes("cursor=next")
				? { reports: [report(200, 1, "new")], nextCursor: null }
				: { reports: firstPage, nextCursor: "next" };
		});
		renderBoard();

		await waitFor(() => expect(cards("New")).toHaveLength(50));
		expect(within(column("New")).getByText("50+")).toBeDefined();
		fireEvent.click(within(column("New")).getByRole("button", { name: messages.reportList.showMore }));

		await waitFor(() => expect(cards("New")).toHaveLength(51));
		expect(within(column("New")).queryByRole("button", { name: messages.reportList.showMore })).toBeNull();
		expect(within(column("New")).getByText("51")).toBeDefined();
	});
});

describe("BoardPage overlapping moves", () => {
	/** Each `PUT /reports/{id}/position` waits for its own answer, by call order: `settle(n)` places it, `refuse(n)` turns it down. */
	function holdPositions() {
		const held: { path: string; body: unknown; resolve: () => void; reject: (e: Error) => void }[] = [];
		vi.mocked(api.put).mockImplementation(
			(path: string, body) => new Promise<void>((resolve, reject) => held.push({ path, body, resolve, reject })),
		);
		return {
			settle: async (call: number) => {
				const { path, body, resolve } = held[call] ?? {};
				if (!path || !resolve) throw new Error(`No PUT number ${call}`);
				place(path, body);
				await act(async () => resolve());
			},
			refuse: async (call: number) => {
				await act(async () => held[call]?.reject(new ApiError(403, "hub_forbidden", "No")));
			},
		};
	}
	const dropWithKeys = (number: number, keys: string[]) => {
		for (const key of [" ", ...keys, "Enter"]) fireEvent.keyDown(card(number), { key });
	};

	it("says a refused move failed even when another one started after it", async () => {
		const hub = holdPositions();
		renderBoard();
		await waitFor(() => expect(cards("Accepted")).toHaveLength(1));

		dropWithKeys(4, ["ArrowRight"]);
		await waitFor(() => expect(cards("Fixed")).toHaveLength(1));
		dropWithKeys(1, ["ArrowRight"]);
		await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
		await hub.refuse(0);

		await waitFor(() => expect(live().textContent).toBe(text.failed(4, "Accepted")));
		expect(screen.getByRole("alert").textContent).toBe(messages.errors.hub_forbidden);
		await hub.settle(1);
		await waitFor(() => expect(live().textContent).toBe(text.movedAt(1, "Accepted", 1)));
	});

	it("never shows a card twice when an earlier move of it is refused, nor reads the columns before the last answer", async () => {
		const hub = holdPositions();
		renderBoard();
		await waitFor(() => expect(cards("Accepted")).toHaveLength(1));
		const reads = columnCalls().length;

		dropWithKeys(1, ["ArrowDown"]);
		await waitFor(() => expect(api.put).toHaveBeenCalledWith("/reports/1/position", { after: 2 }));
		dropWithKeys(1, ["ArrowRight"]);
		await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
		await hub.refuse(0);

		const shown = () => document.querySelectorAll('a[href^="/board/1?"]').length;
		expect(shown()).toBe(1);
		expect(cards("Accepted").map((link) => link.getAttribute("href"))).toContain("/board/1?project=1");
		expect(columnCalls()).toHaveLength(reads);
		await hub.settle(1);
		await waitFor(() => expect(columnCalls().length).toBeGreaterThan(reads));
		await waitFor(() => expect(cards("Accepted")).toHaveLength(2));
		expect(shown()).toBe(1);
	});
});

describe("BoardPage keyboard moves", () => {
	it("picks a card up with Space, moves it to another column with the arrows, and drops it with Enter", async () => {
		let answer: (value: unknown) => void = () => {};
		vi.mocked(api.put).mockImplementationOnce(
			(path: string, body) =>
				new Promise((resolve) => {
					answer = resolve;
					place(path, body);
				}),
		);
		renderBoard();
		const first = await waitFor(() => card(1));
		first.focus();

		fireEvent.keyDown(first, { key: " " });
		expect(live().textContent).toBe(text.picked(1, "New"));
		fireEvent.keyDown(first, { key: "ArrowRight" });
		fireEvent.keyDown(first, { key: "ArrowRight" });
		expect(live().textContent).toBe(text.overAt("Fixed", 1, 1));
		fireEvent.keyDown(first, { key: "ArrowRight" });
		fireEvent.keyDown(first, { key: "Enter" });

		await waitFor(() => expect(api.put).toHaveBeenCalledWith("/reports/1/position", { status: "fixed", after: null }));
		expect(api.patch).not.toHaveBeenCalled();
		// Moved at once, before the hub answers, and the focus follows the card.
		await waitFor(() => expect(cards("Fixed")).toHaveLength(1));
		expect(cards("New")).toHaveLength(1);
		await waitFor(() => expect(document.activeElement).toBe(card(1)));
		await act(async () => answer(undefined));
		expect(live().textContent).toBe(text.movedAt(1, "Fixed", 1));
	});

	it("chooses the card's place in another column with Up and Down", async () => {
		let answer: (value: unknown) => void = () => {};
		vi.mocked(api.put).mockImplementationOnce(
			(path: string, body) =>
				new Promise((resolve) => {
					answer = resolve;
					place(path, body);
				}),
		);
		renderBoard();
		await waitFor(() => expect(cards("Accepted")).toHaveLength(1));
		const first = card(1);
		first.focus();

		fireEvent.keyDown(first, { key: " " });
		fireEvent.keyDown(first, { key: "ArrowRight" });
		expect(live().textContent).toBe(text.overAt("Accepted", 1, 2));
		expect(column("Accepted").querySelector(".drop-line")).not.toBeNull();
		fireEvent.keyDown(first, { key: "ArrowDown" });
		expect(live().textContent).toBe(text.placed(2, 2));
		fireEvent.keyDown(first, { key: "ArrowDown" });
		expect(live().textContent).toBe(text.placed(2, 2));
		fireEvent.keyDown(first, { key: "Enter" });

		await waitFor(() => expect(api.put).toHaveBeenCalledWith("/reports/1/position", { status: "confirmed", after: 4 }));
		// Shown at once in its place, before the hub answers.
		await waitFor(() =>
			expect(cards("Accepted").map((link) => link.getAttribute("href"))).toEqual([
				"/board/4?project=1",
				"/board/1?project=1",
			]),
		);
		await act(async () => answer(undefined));
		await waitFor(() => expect(live().textContent).toBe(text.movedAt(1, "Accepted", 2)));
		expect(cards("Accepted").map((link) => link.getAttribute("href"))).toEqual([
			"/board/4?project=1",
			"/board/1?project=1",
		]);
	});

	it("reorders within its own column again once the card comes back to it", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));

		fireEvent.keyDown(first, { key: " " });
		fireEvent.keyDown(first, { key: "ArrowRight" });
		fireEvent.keyDown(first, { key: "ArrowLeft" });
		expect(live().textContent).toBe(text.overAt("New", 1, 2));
		fireEvent.keyDown(first, { key: "ArrowDown" });
		fireEvent.keyDown(first, { key: "Enter" });

		await waitFor(() => expect(api.put).toHaveBeenCalledWith("/reports/1/position", { after: 2 }));
	});

	it("keeps the chosen place when an arrow finds no other column", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));

		fireEvent.keyDown(first, { key: " " });
		fireEvent.keyDown(first, { key: "ArrowDown" });
		fireEvent.keyDown(first, { key: "ArrowLeft" });
		fireEvent.keyDown(first, { key: "Home" });
		expect(live().textContent).toBe(text.placed(2, 2));
		fireEvent.keyDown(first, { key: "Enter" });

		await waitFor(() => expect(api.put).toHaveBeenCalledWith("/reports/1/position", { after: 2 }));
	});

	it("moves a card down its own column with Down, then puts it there on Enter", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));
		first.focus();

		fireEvent.keyDown(first, { key: " " });
		fireEvent.keyDown(first, { key: "ArrowDown" });
		expect(live().textContent).toBe(text.placed(2, 2));
		fireEvent.keyDown(first, { key: "ArrowDown" });
		fireEvent.keyDown(first, { key: "Enter" });

		await waitFor(() => expect(api.put).toHaveBeenCalledWith("/reports/1/position", { after: 2 }));
		expect(cards("New").map((link) => link.getAttribute("href"))).toEqual(["/board/2?project=1", "/board/1?project=1"]);
		await waitFor(() => expect(live().textContent).toBe(text.reordered(1, 2, "New")));
		expect(api.patch).not.toHaveBeenCalled();
	});

	it("puts the card back in its place when the hub refuses the new position", async () => {
		vi.mocked(api.put).mockRejectedValueOnce(new ApiError(403, "hub_forbidden", "No"));
		renderBoard();
		const second = await waitFor(() => card(2));

		fireEvent.keyDown(second, { key: " " });
		fireEvent.keyDown(second, { key: "ArrowUp" });
		fireEvent.keyDown(second, { key: "Enter" });

		await waitFor(() => expect(api.put).toHaveBeenCalledWith("/reports/2/position", { after: null }));
		await waitFor(() => expect(live().textContent).toBe(text.failed(2, "New")));
		expect(cards("New").map((link) => link.getAttribute("href"))).toEqual(["/board/1?project=1", "/board/2?project=1"]);
	});

	it("drops a card back where it was without asking the hub", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));

		fireEvent.keyDown(first, { key: " " });
		fireEvent.keyDown(first, { key: "Enter" });

		expect(live().textContent).toBe(text.cancelled(1, "New"));
		expect(api.put).not.toHaveBeenCalled();
		expect(api.patch).not.toHaveBeenCalled();
	});

	it("focuses the column when the moved card is not among its cards once read again", async () => {
		// The hub's first page of "Fixed" no longer holds the card (newer ones fill it).
		let answer: (value: unknown) => void = () => {};
		vi.mocked(api.put).mockImplementationOnce(
			(path: string) =>
				new Promise((resolve) => {
					answer = resolve;
					stored = stored.filter((row) => `/reports/${row.id}/position` !== path);
				}),
		);
		renderBoard();
		const first = await waitFor(() => card(1));
		first.focus();

		fireEvent.keyDown(first, { key: " " });
		fireEvent.keyDown(first, { key: "End" });
		fireEvent.keyDown(first, { key: "Enter" });
		await waitFor(() => expect(document.activeElement).toBe(within(column("Fixed")).getByRole("link")));
		await act(async () => answer(undefined));

		await waitFor(() => expect(cards("Fixed")).toHaveLength(0));
		expect(document.activeElement).toBe(within(column("Fixed")).getByRole("heading"));
	});

	it("puts the card back where it was on Escape, without asking the hub", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));

		fireEvent.keyDown(first, { key: " " });
		fireEvent.keyDown(first, { key: "ArrowRight" });
		fireEvent.keyDown(first, { key: "Escape" });
		fireEvent.keyDown(first, { key: "Enter" });

		expect(live().textContent).toBe(text.cancelled(1, "New"));
		expect(api.put).not.toHaveBeenCalled();
		expect(cards("New")).toHaveLength(2);
		expect(column("Accepted").querySelector(".drop-line")).toBeNull();
	});

	it("moves the card back and says why when the hub refuses", async () => {
		vi.mocked(api.put).mockRejectedValueOnce(new ApiError(403, "hub_forbidden", "No"));
		renderBoard();
		const first = await waitFor(() => card(1));

		fireEvent.keyDown(first, { key: " " });
		fireEvent.keyDown(first, { key: "End" });
		fireEvent.keyDown(first, { key: "Enter" });

		await waitFor(() => expect(live().textContent).toBe(text.failed(1, "New")));
		expect(cards("New")).toHaveLength(2);
		expect(cards("Fixed")).toHaveLength(0);
		expect(screen.getByRole("alert").textContent).toBe(messages.errors.hub_forbidden);
	});

	it("moves the focus between the cards of a column with Up and Down", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));
		first.focus();

		fireEvent.keyDown(first, { key: "ArrowDown" });

		expect(document.activeElement).toBe(card(2));
	});

	it("leaves Up and Down to the controls of a card's ⋮ menu", async () => {
		renderBoard();
		await waitFor(() => card(1));
		const open = screen.getByRole("button", { name: menu.open(1) });
		fireEvent.click(open);
		const statusPicker = screen.getByRole("combobox", { name: bulk.status });
		statusPicker.focus();

		fireEvent.keyDown(statusPicker, { key: "ArrowDown" });

		expect(await screen.findByRole("option", { name: "Accepted" })).not.toBeNull();
		expect(document.activeElement).toBe(statusPicker);

		open.focus();
		fireEvent.keyDown(open, { key: "ArrowDown" });
		expect(document.activeElement).toBe(open);
	});

	it("does not pick up a card of a project the user only reads", async () => {
		renderBoard("/board?project=2");
		const readOnly = await waitFor(() => card(3));

		fireEvent.keyDown(readOnly, { key: " " });
		fireEvent.keyDown(readOnly, { key: "ArrowRight" });
		fireEvent.keyDown(readOnly, { key: "Enter" });

		expect(live().textContent).toBe("");
		expect(api.put).not.toHaveBeenCalled();
		expect(readOnly.getAttribute("draggable")).toBe("false");
	});
});

describe("BoardPage drag and drop", () => {
	const dataTransfer = () => ({ setData: vi.fn(), effectAllowed: "", dropEffect: "" });

	it("moves a card dropped at the top of another column", async () => {
		renderBoard();
		await waitFor(() => expect(cards("Accepted")).toHaveLength(1));
		const transfer = dataTransfer();

		fireEvent.dragStart(card(1), { dataTransfer: transfer });
		fireEvent.dragOver(column("Accepted"), { dataTransfer: transfer });
		expect(column("Accepted").querySelector(".drop-line")).not.toBeNull();
		fireEvent.drop(column("Accepted"), { dataTransfer: transfer });
		fireEvent.dragEnd(card(1), { dataTransfer: transfer });

		await waitFor(() =>
			expect(api.put).toHaveBeenCalledWith("/reports/1/position", { status: "confirmed", after: null }),
		);
		await waitFor(() => expect(cards("Accepted")).toHaveLength(2));
		expect(api.patch).not.toHaveBeenCalled();
	});

	it("moves a card dropped below a card of another column right after it", async () => {
		renderBoard();
		await waitFor(() => expect(cards("Accepted")).toHaveLength(1));
		const transfer = dataTransfer();

		fireEvent.dragStart(card(1), { dataTransfer: transfer });
		const over = createEvent.dragOver(card(4), { dataTransfer: transfer });
		Object.defineProperty(over, "clientY", { value: 10 });
		fireEvent(card(4), over);
		const line = column("Accepted").querySelector(".drop-line");
		expect(line?.previousElementSibling?.querySelector("[data-report]")?.getAttribute("data-report")).toBe("4");
		fireEvent.drop(card(4), { dataTransfer: transfer });

		await waitFor(() => expect(api.put).toHaveBeenCalledWith("/reports/1/position", { status: "confirmed", after: 4 }));
		await waitFor(() =>
			expect(cards("Accepted").map((link) => link.getAttribute("href"))).toEqual([
				"/board/4?project=1",
				"/board/1?project=1",
			]),
		);
	});

	it("shows where a card goes in an empty column, and drops it there", async () => {
		renderBoard();
		await waitFor(() => expect(cards("Accepted")).toHaveLength(1));
		const transfer = dataTransfer();

		fireEvent.dragStart(card(1), { dataTransfer: transfer });
		fireEvent.dragOver(column("Fixed"), { dataTransfer: transfer });
		expect(column("Fixed").querySelector(".drop-line")).not.toBeNull();
		expect(within(column("Fixed")).queryByText(text.emptyColumn)).toBeNull();
		fireEvent.drop(column("Fixed"), { dataTransfer: transfer });

		await waitFor(() => expect(api.put).toHaveBeenCalledWith("/reports/1/position", { status: "fixed", after: null }));
	});

	it("reorders a card dropped below another of its column", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));
		const transfer = dataTransfer();

		fireEvent.dragStart(first, { dataTransfer: transfer });
		// Below the second card's middle (its box is empty here, so any positive offset is below it). The test DOM's
		// drag events carry no pointer position: it is given by hand.
		const over = createEvent.dragOver(card(2), { dataTransfer: transfer });
		Object.defineProperty(over, "clientY", { value: 10 });
		fireEvent(card(2), over);
		expect(column("New").querySelector(".drop-line")).not.toBeNull();
		fireEvent.drop(card(2), { dataTransfer: transfer });

		await waitFor(() => expect(api.put).toHaveBeenCalledWith("/reports/1/position", { after: 2 }));
		expect(api.patch).not.toHaveBeenCalled();
	});

	it("does nothing for a card dropped back where it was", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));
		const transfer = dataTransfer();

		fireEvent.dragStart(first, { dataTransfer: transfer });
		fireEvent.drop(column("New"), { dataTransfer: transfer });

		expect(api.patch).not.toHaveBeenCalled();
		expect(api.put).not.toHaveBeenCalled();
	});
});

describe("BoardPage errors", () => {
	it("reads the projects again on Try again when they failed", async () => {
		const listed = vi.mocked(api.get).getMockImplementation();
		let projectsFail = true;
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (path === "/projects") {
				if (projectsFail) throw new ApiError(500, "hub_internal_error", "Down");
				return { projects: [project(1, "write")] };
			}
			return listed?.(path);
		});
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
		});
		client.setQueryData(queryKeys.me, ME);
		client.setQueryData(queryKeys.statuses, { statuses: STATUSES });
		client.setQueryData(queryKeys.priorities, { priorities: PRIORITIES });
		const router = createMemoryRouter([{ path: "/board/:reportId?", element: <BoardPage /> }], {
			initialEntries: ["/board?project=1"],
		});
		render(
			<QueryClientProvider client={client}>
				<RouterProvider router={router} />
			</QueryClientProvider>,
		);

		const retry = await screen.findByRole("button", { name: messages.retry });
		projectsFail = false;
		fireEvent.click(retry);

		await waitFor(() => expect(screen.getAllByRole("region", { name: /^(New|Accepted|Fixed)$/ })).toHaveLength(3));
	});
});
