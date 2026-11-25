// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../../src/shared/projects.js";
import type { Assignee, Priority, ReportActivityEntry, ReportDetail, Status } from "../../src/shared/reports.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { queryKeys } from "../../src/ui/query-client.js";
import { ReportPane } from "../../src/ui/ReportPane.js";

const text = messages.report;

// Every request stays pending unless a test answers it: the cache below is all the pane gets.
const pending = () => new Promise<never>(() => {});
vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(pending);
	vi.mocked(api.post).mockImplementation(pending);
	vi.mocked(api.patch).mockImplementation(pending);
	vi.mocked(api.delete).mockImplementation(pending);
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

const PROJECT: Project = {
	id: 1,
	name: "Boulangerie Martin",
	color: "purple",
	createdAt: "2026-11-24T10:00:00.000Z",
	archivedAt: null,
	rights: { reports: "write", settings: "read", notifications: "none" },
	key: null,
	masking: null,
};
const STATUSES: Status[] = [
	{ key: "seen", label: "Seen", color: "purple", position: 0, isDone: false, isLocked: true },
	{ key: "fixed", label: "Fixed", color: "green", position: 1, isDone: true, isLocked: false },
];
const PRIORITIES: Priority[] = [
	{ key: "low", label: "Low", color: "grey", position: 0, isDefault: true },
	{ key: "high", label: "High", color: "orange", position: 1, isDefault: false },
];
const REPORT: ReportDetail = {
	id: 7,
	projectId: 1,
	number: 3,
	createdAt: "2026-11-24T10:00:00.000Z",
	description: "The button does nothing",
	pageUrl: "https://shop.example.com/cart",
	context: {
		schema_version: 1,
		widget_version: "0.1.0",
		url: "https://shop.example.com/cart",
		title: "Cart",
		locale: "fr-FR",
		timezone: "Europe/Paris",
		user_agent: "Mozilla/5.0",
		viewport: "1280x720",
		element: null,
		console: [],
		network: [],
	},
	hasScreenshot: false,
	reporterEmail: null,
	reporterEmailUnreadable: false,
	status: "seen",
	priority: "low",
	assigneeId: null,
	seenAt: "2026-11-24T10:01:00.000Z",
	statusChangedAt: null,
	doneAt: null,
};

const ASSIGNEES: Assignee[] = [
	{ id: "u1", name: "David" },
	{ id: "u2", name: "Inès" },
];
const ACTIVITY: ReportActivityEntry[] = [
	{ id: 1, at: "2026-11-24T10:00:00.000Z", kind: "created", user: null, fromValue: null, toValue: null, body: null },
	{
		id: 2,
		at: "2026-11-24T10:05:00.000Z",
		kind: "assignee",
		user: { id: "u1", name: "David" },
		fromValue: null,
		toValue: "u2",
		body: null,
	},
	{
		id: 3,
		at: "2026-11-24T10:06:00.000Z",
		kind: "note",
		user: { id: "u2", name: "Inès" },
		fromValue: null,
		toValue: null,
		body: "Same 502 as #104 last month?",
	},
];

function renderPane({
	reports = "write",
	activity = [],
	onDeleted = () => {},
}: {
	reports?: "read" | "write";
	activity?: ReportActivityEntry[];
	onDeleted?: () => void;
} = {}) {
	const client = new QueryClient();
	client.setQueryData(queryKeys.projects, { projects: [{ ...PROJECT, rights: { ...PROJECT.rights, reports } }] });
	client.setQueryData(queryKeys.assignees(PROJECT.id), { assignees: ASSIGNEES });
	client.setQueryData(queryKeys.statuses, { statuses: STATUSES });
	client.setQueryData(queryKeys.priorities, { priorities: PRIORITIES });
	client.setQueryData(queryKeys.report(REPORT.id), REPORT);
	client.setQueryData(queryKeys.reportActivity(REPORT.id), { activity });
	render(
		<QueryClientProvider client={client}>
			<ReportPane reportId={REPORT.id} onDeleted={onDeleted} />
		</QueryClientProvider>,
	);
}

describe("ReportPane", () => {
	it("keeps the priority field focused and usable while the change saves, sending it once", async () => {
		renderPane();
		const priority = screen.getByRole("combobox", { name: messages.report.priority });
		priority.focus();
		fireEvent.keyDown(priority, { key: "ArrowDown" });
		fireEvent.keyDown(priority, { key: "ArrowDown" });
		fireEvent.keyDown(priority, { key: "Enter" });
		expect(await screen.findByText(messages.report.saving)).not.toBeNull();
		expect(priority.hasAttribute("disabled")).toBe(false);
		expect(document.activeElement).toBe(priority);
		fireEvent.keyDown(priority, { key: "ArrowDown" });
		fireEvent.keyDown(priority, { key: "ArrowDown" });
		fireEvent.keyDown(priority, { key: "Enter" });
		expect(api.patch).toHaveBeenCalledTimes(1);
		expect(api.patch).toHaveBeenCalledWith(`/reports/${REPORT.id}`, { priority: "high" });
	});

	it("assigns the report to someone who reads the project's reports, or to nobody", async () => {
		renderPane();
		const assignee = screen.getByRole("combobox", { name: text.assignee });
		expect(assignee.textContent).toContain(text.nobody);
		assignee.focus();
		fireEvent.keyDown(assignee, { key: "ArrowDown" });
		fireEvent.click(screen.getByRole("option", { name: "Inès" }));
		await waitFor(() => expect(api.patch).toHaveBeenCalledWith(`/reports/${REPORT.id}`, { assigneeId: "u2" }));
	});

	it("shows an assignee who no longer reads the project instead of nobody", () => {
		const client = new QueryClient();
		client.setQueryData(queryKeys.projects, { projects: [PROJECT] });
		client.setQueryData(queryKeys.assignees(PROJECT.id), { assignees: ASSIGNEES });
		client.setQueryData(queryKeys.report(REPORT.id), { ...REPORT, assigneeId: "u9" });
		client.setQueryData(queryKeys.reportActivity(REPORT.id), { activity: [] });
		render(
			<QueryClientProvider client={client}>
				<ReportPane reportId={REPORT.id} onDeleted={() => {}} />
			</QueryClientProvider>,
		);
		expect(screen.getByRole("combobox", { name: text.assignee }).textContent).toContain(text.noAccess);
	});

	it("shows notes and changes in one history, oldest first, notes as written", () => {
		renderPane({ activity: ACTIVITY });
		const history = screen.getByRole("list", { name: text.history });
		const items = within(history).getAllByRole("listitem");
		expect(items.map((item) => item.textContent)).toEqual([
			expect.stringContaining("Reported"),
			expect.stringContaining("David · Assignee: Nobody → Inès"),
			expect.stringContaining("Same 502 as #104 last month?"),
		]);
		expect(items[2]?.textContent).toContain("Inès");
		expect(items[2]?.textContent).toContain(text.noteLabel);
	});

	it("adds an internal note, trimmed, then empties the field", async () => {
		vi.mocked(api.post).mockResolvedValue(ACTIVITY[2]);
		renderPane();
		const field = screen.getByRole("textbox", { name: text.addNote });
		const submit = screen.getByRole("button", { name: text.addNoteSubmit });
		fireEvent.change(field, { target: { value: "   " } });
		expect(submit.hasAttribute("disabled")).toBe(true);
		fireEvent.change(field, { target: { value: "  Same 502 as #104?  " } });
		fireEvent.click(submit);
		await waitFor(() =>
			expect(api.post).toHaveBeenCalledWith(`/reports/${REPORT.id}/notes`, { body: "Same 502 as #104?" }),
		);
		await waitFor(() => expect((field as HTMLTextAreaElement).value).toBe(""));
	});

	it("deletes the report after a confirmation, then leaves it", async () => {
		vi.mocked(api.delete).mockResolvedValue(undefined);
		const onDeleted = vi.fn();
		renderPane({ onDeleted });
		fireEvent.click(screen.getByRole("button", { name: text.delete }));
		expect(api.delete).not.toHaveBeenCalled();
		const dialog = screen.getByRole("dialog", { name: text.deleteTitle(REPORT.number) });
		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));
		await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`/reports/${REPORT.id}`));
		await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(REPORT.number));
	});

	it("shows everything read-only without reports: write", () => {
		renderPane({ reports: "read", activity: ACTIVITY });
		expect(screen.getByRole("combobox", { name: text.assignee }).hasAttribute("disabled")).toBe(true);
		expect(screen.getByRole("combobox", { name: messages.report.priority }).hasAttribute("disabled")).toBe(true);
		expect(screen.queryByRole("textbox", { name: text.addNote })).toBeNull();
		expect(screen.queryByRole("button", { name: text.delete })).toBeNull();
		expect(within(screen.getByRole("list", { name: messages.report.track })).queryAllByRole("button")).toEqual([]);
		expect(screen.getByText("Same 502 as #104 last month?")).not.toBeNull();
	});
});
