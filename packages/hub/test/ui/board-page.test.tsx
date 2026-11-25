// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import type { Project } from "../../src/shared/projects.js";
import type { Priority, ReportSummary, Status } from "../../src/shared/reports.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { BoardPage } from "../../src/ui/pages/BoardPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const text = messages.board;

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
// Given out of order: the board follows their positions.
const STATUSES: Status[] = [
	{ key: "fixed", label: null, color: "green", position: 2, isDone: true, isLocked: false },
	{ key: "new", label: null, color: "purple", position: 0, isDone: false, isLocked: true },
	{ key: "confirmed", label: "Accepted", color: "orange", position: 1, isDone: false, isLocked: false },
];
const PRIORITIES: Priority[] = [
	{ key: "normal", label: null, color: "grey", position: 0, isDefault: true },
	{ key: "high", label: null, color: "orange", position: 1, isDefault: false },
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
const ME: Me = { user: { id: "u1", name: "Ada", email: "ada@example.com", role: "member" }, csrfToken: "t" };

/** The hub's reports, which PATCH changes, so that reading a column again gives what the hub holds. */
let stored: ReportSummary[] = [];

beforeEach(() => {
	stored = [
		report(1, 1, "new", { priority: "high", assignee: { id: "u2", name: "Inès Nord" } }),
		report(2, 1, "new"),
		report(3, 2, "confirmed"),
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
		if (path.startsWith("/projects/")) return { assignees: [{ id: "u2", name: "Inès Nord" }] };
		throw new Error(`Unexpected GET ${path}`);
	});
	vi.mocked(api.patch).mockImplementation(async (path: string, body) => {
		const id = Number(path.split("/").at(-1));
		const { status } = body as { status: string };
		stored = stored.map((row) => (row.id === id ? { ...row, status } : row));
		return {};
	});
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderBoard(path = "/board", projects = [project(1, "write"), project(2, "read")]) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
	});
	client.setQueryData(queryKeys.me, ME);
	client.setQueryData(queryKeys.projects, { projects });
	client.setQueryData(queryKeys.statuses, { statuses: STATUSES });
	client.setQueryData(queryKeys.priorities, { priorities: PRIORITIES });
	const router = createMemoryRouter([{ path: "/board/:reportId?", element: <BoardPage /> }], {
		initialEntries: [path],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return { router, client };
}

const column = (name: string) => screen.getByRole("region", { name });
const card = (number: number) => screen.getByRole("link", { name: new RegExp(`^Report ${number}\\b`) });
const live = () => document.querySelector("[aria-live=assertive]") as HTMLElement;

describe("BoardPage columns", () => {
	it("shows one column per status in position order, each with its cards", async () => {
		renderBoard();

		const regions = await screen.findAllByRole("region");
		expect(regions.map((region) => region.getAttribute("aria-label"))).toEqual(["New", "Accepted", "Fixed"]);
		await waitFor(() => expect(within(column("New")).getAllByRole("link")).toHaveLength(2));
		expect(within(column("Accepted")).getByRole("link").textContent).toContain("Report 3");
		expect(within(column("Fixed")).queryAllByRole("link")).toHaveLength(0);
		expect(within(column("Fixed")).getByText(text.emptyColumn)).toBeDefined();
		expect(api.get).toHaveBeenCalledWith(expect.stringMatching(/^\/reports\?sort=newest&status=fixed$/));
	});

	it("shows a card's number, project, priority and assignee, and opens the report like the list", async () => {
		renderBoard("/board?project=1");

		const first = await waitFor(() => card(1));
		expect(first.textContent).toContain("#1");
		expect(first.textContent).toContain("Shop 1");
		expect(first.textContent).toContain("High");
		expect(within(first).getByText(text.assignedTo("Inès Nord"))).toBeDefined();
		expect(first.getAttribute("href")).toBe("/board/1?project=1");
		expect(api.get).toHaveBeenCalledWith(expect.stringContaining("project=1"));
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

		await waitFor(() => expect(within(column("New")).getAllByRole("link")).toHaveLength(50));
		expect(within(column("New")).getByText("50+")).toBeDefined();
		fireEvent.click(within(column("New")).getByRole("button", { name: messages.reportList.showMore }));

		await waitFor(() => expect(within(column("New")).getAllByRole("link")).toHaveLength(51));
		expect(within(column("New")).queryByRole("button", { name: messages.reportList.showMore })).toBeNull();
		expect(within(column("New")).getByText("51")).toBeDefined();
	});
});

describe("BoardPage keyboard moves", () => {
	it("picks a card up with Space, moves it with the arrows, and drops it with Enter", async () => {
		let answer: (value: unknown) => void = () => {};
		vi.mocked(api.patch).mockImplementationOnce(
			(path: string, body) =>
				new Promise((resolve) => {
					answer = resolve;
					stored = stored.map((row) => (`/reports/${row.id}` === path ? { ...row, ...(body as object) } : row));
				}),
		);
		renderBoard();
		const first = await waitFor(() => card(1));
		first.focus();

		fireEvent.keyDown(first, { key: " " });
		expect(live().textContent).toBe(text.picked(1, "New"));
		fireEvent.keyDown(first, { key: "ArrowRight" });
		fireEvent.keyDown(first, { key: "ArrowRight" });
		expect(live().textContent).toBe(text.over("Fixed"));
		fireEvent.keyDown(first, { key: "ArrowRight" });
		fireEvent.keyDown(first, { key: "Enter" });

		await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/reports/1", { status: "fixed" }));
		// Moved at once, before the hub answers, and the focus follows the card.
		await waitFor(() => expect(within(column("Fixed")).getAllByRole("link")).toHaveLength(1));
		expect(within(column("New")).getAllByRole("link")).toHaveLength(1);
		await waitFor(() => expect(document.activeElement).toBe(card(1)));
		await act(async () => answer({}));
		expect(live().textContent).toBe(text.moved(1, "Fixed"));
	});

	it("focuses the column when the moved card is not among its cards once read again", async () => {
		// The hub's first page of "Fixed" no longer holds the card (newer ones fill it).
		let answer: (value: unknown) => void = () => {};
		vi.mocked(api.patch).mockImplementationOnce(
			(path: string) =>
				new Promise((resolve) => {
					answer = resolve;
					stored = stored.filter((row) => `/reports/${row.id}` !== path);
				}),
		);
		renderBoard();
		const first = await waitFor(() => card(1));
		first.focus();

		fireEvent.keyDown(first, { key: " " });
		fireEvent.keyDown(first, { key: "End" });
		fireEvent.keyDown(first, { key: "Enter" });
		await waitFor(() => expect(document.activeElement).toBe(within(column("Fixed")).getByRole("link")));
		await act(async () => answer({}));

		await waitFor(() => expect(within(column("Fixed")).queryAllByRole("link")).toHaveLength(0));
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
		expect(api.patch).not.toHaveBeenCalled();
		expect(within(column("New")).getAllByRole("link")).toHaveLength(2);
	});

	it("moves the card back and says why when the hub refuses", async () => {
		vi.mocked(api.patch).mockRejectedValueOnce(new ApiError(403, "hub_forbidden", "No"));
		renderBoard();
		const first = await waitFor(() => card(1));

		fireEvent.keyDown(first, { key: " " });
		fireEvent.keyDown(first, { key: "End" });
		fireEvent.keyDown(first, { key: "Enter" });

		await waitFor(() => expect(live().textContent).toBe(text.failed(1, "New")));
		expect(within(column("New")).getAllByRole("link")).toHaveLength(2);
		expect(within(column("Fixed")).queryAllByRole("link")).toHaveLength(0);
		expect(screen.getByRole("alert").textContent).toBe(messages.errors.hub_forbidden);
	});

	it("moves the focus between the cards of a column with Up and Down", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));
		first.focus();

		fireEvent.keyDown(first, { key: "ArrowDown" });

		expect(document.activeElement).toBe(card(2));
	});

	it("does not pick up a card of a project the user only reads", async () => {
		renderBoard();
		const readOnly = await waitFor(() => card(3));

		fireEvent.keyDown(readOnly, { key: " " });
		fireEvent.keyDown(readOnly, { key: "ArrowRight" });
		fireEvent.keyDown(readOnly, { key: "Enter" });

		expect(live().textContent).toBe("");
		expect(api.patch).not.toHaveBeenCalled();
		expect(readOnly.getAttribute("draggable")).toBe("false");
		expect(card(1).getAttribute("draggable")).toBe("true");
	});
});

describe("BoardPage drag and drop", () => {
	it("moves a card dropped on another column", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));
		const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };

		fireEvent.dragStart(first, { dataTransfer });
		fireEvent.dragOver(column("Accepted"), { dataTransfer });
		fireEvent.drop(column("Accepted"), { dataTransfer });
		fireEvent.dragEnd(first, { dataTransfer });

		await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/reports/1", { status: "confirmed" }));
		await waitFor(() => expect(within(column("Accepted")).getAllByRole("link")).toHaveLength(2));
	});

	it("does nothing for a card dropped back on its own column", async () => {
		renderBoard();
		const first = await waitFor(() => card(1));
		const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };

		fireEvent.dragStart(first, { dataTransfer });
		fireEvent.drop(column("New"), { dataTransfer });

		expect(api.patch).not.toHaveBeenCalled();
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
			initialEntries: ["/board"],
		});
		render(
			<QueryClientProvider client={client}>
				<RouterProvider router={router} />
			</QueryClientProvider>,
		);

		const retry = await screen.findByRole("button", { name: messages.retry });
		projectsFail = false;
		fireEvent.click(retry);

		await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(3));
	});
});
