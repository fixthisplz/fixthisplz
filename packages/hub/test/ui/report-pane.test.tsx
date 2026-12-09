// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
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
	widgetDisplay: null,
};
const STATUSES: Status[] = [
	{
		projectId: 1,
		key: "seen",
		label: "Seen",
		color: "purple",
		position: 0,
		isDone: false,
		isLocked: true,
		isResolved: false,
	},
	{
		projectId: 1,
		key: "fixed",
		label: "Fixed",
		color: "green",
		position: 1,
		isDone: true,
		isLocked: false,
		isResolved: false,
	},
];
const PRIORITIES: Priority[] = [
	{ projectId: 1, key: "low", label: "Low", color: "grey", position: 0, isDefault: true },
	{ projectId: 1, key: "high", label: "High", color: "orange", position: 1, isDefault: false },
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
	status: "seen",
	priority: "low",
	assigneeId: null,
	seenAt: "2026-11-24T10:01:00.000Z",
	statusChangedAt: null,
	doneAt: null,
	screenshotRemovedAt: null,
	reporterEmailRemovedAt: null,
	anonymisedAt: null,
	screenshotMissing: false,
};

const ASSIGNEES: Assignee[] = [
	{ id: "u1", name: "David" },
	{ id: "u2", name: "Inès" },
];
const ACTIVITY: ReportActivityEntry[] = [
	{
		id: 1,
		at: "2026-11-24T10:00:00.000Z",
		kind: "created",
		user: null,
		fromValue: null,
		toValue: null,
		body: null,
		editedAt: null,
		mentions: [],
	},
	{
		id: 2,
		at: "2026-11-24T10:05:00.000Z",
		kind: "assignee",
		user: { id: "u1", name: "David" },
		fromValue: null,
		toValue: "u2",
		body: null,
		editedAt: null,
		mentions: [],
	},
	{
		id: 3,
		at: "2026-11-24T10:06:00.000Z",
		kind: "note",
		user: { id: "u2", name: "Inès" },
		fromValue: null,
		toValue: null,
		body: "Same 502 as #104 last month?",
		editedAt: null,
		mentions: [],
	},
];

const ME: Me = {
	user: { id: "u1", name: "David", email: "david@example.com", role: "member", language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required: false },
	tips: { enabled: false },
};
const MENTIONABLE = [...ASSIGNEES, { id: "u3", name: "Iris" }];

function renderPane({
	reports = "write",
	activity = [],
	onDeleted = () => {},
	onClose = () => {},
	me = ME,
	report = REPORT,
}: {
	report?: ReportDetail;
	reports?: "read" | "write";
	activity?: ReportActivityEntry[];
	onDeleted?: () => void;
	onClose?: () => void;
	me?: Me;
} = {}) {
	const client = new QueryClient();
	client.setQueryData(queryKeys.me, me);
	client.setQueryData(queryKeys.mentionable(PROJECT.id), { people: MENTIONABLE });
	client.setQueryData(queryKeys.projects, { projects: [{ ...PROJECT, rights: { ...PROJECT.rights, reports } }] });
	client.setQueryData(queryKeys.assignees(PROJECT.id), { assignees: ASSIGNEES });
	client.setQueryData(queryKeys.statuses, { statuses: STATUSES });
	client.setQueryData(queryKeys.priorities, { priorities: PRIORITIES });
	client.setQueryData(queryKeys.report(REPORT.id), report);
	client.setQueryData(queryKeys.reportActivity(REPORT.id), { activity });
	render(
		<QueryClientProvider client={client}>
			<ReportPane reportId={REPORT.id} onDeleted={onDeleted} onClose={onClose} />
		</QueryClientProvider>,
	);
	return client;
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
		const assignee = screen.getByRole<HTMLInputElement>("combobox", { name: text.assignee });
		expect(assignee.value).toBe(text.nobody);
		fireEvent.change(assignee, { target: { value: "in" } });
		fireEvent.click(screen.getByRole("option", { name: "Inès" }));
		await waitFor(() => expect(api.patch).toHaveBeenCalledWith(`/reports/${REPORT.id}`, { assigneeId: "u2" }));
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
		const field = screen.getByRole("combobox", { name: text.addNote });
		const submit = screen.getByRole("button", { name: text.addNoteSubmit });
		fireEvent.change(field, { target: { value: "   " } });
		expect(submit.hasAttribute("disabled")).toBe(true);
		fireEvent.change(field, { target: { value: "  Same 502 as #104?  " } });
		fireEvent.click(submit);
		await waitFor(() =>
			expect(api.post).toHaveBeenCalledWith(`/reports/${REPORT.id}/notes`, {
				body: "Same 502 as #104?",
				mentions: [],
			}),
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
		expect(screen.queryByRole("combobox", { name: text.addNote })).toBeNull();
		expect(screen.queryByRole("button", { name: text.delete })).toBeNull();
		expect(within(screen.getByRole("list", { name: messages.report.track })).queryAllByRole("button")).toEqual([]);
		expect(screen.getByText("Same 502 as #104 last month?")).not.toBeNull();
	});

	it("shows the report's own project's priorities only", () => {
		const client = new QueryClient();
		client.setQueryData(queryKeys.me, ME);
		client.setQueryData(queryKeys.projects, { projects: [PROJECT] });
		client.setQueryData(queryKeys.statuses, { statuses: STATUSES });
		client.setQueryData(queryKeys.priorities, {
			priorities: [...PRIORITIES, { ...PRIORITIES[1], projectId: 2, label: "Board" } as Priority],
		});
		client.setQueryData(queryKeys.report(REPORT.id), REPORT);
		client.setQueryData(queryKeys.reportActivity(REPORT.id), { activity: [] });
		render(
			<QueryClientProvider client={client}>
				<ReportPane reportId={REPORT.id} onDeleted={() => {}} onClose={() => {}} />
			</QueryClientProvider>,
		);
		const priority = screen.getByRole("combobox", { name: text.priority });
		fireEvent.keyDown(priority, { key: "ArrowDown" });
		expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Low", "High"]);
	});

	it("closes with its close button", () => {
		const onClose = vi.fn();
		renderPane({ onClose });
		fireEvent.click(screen.getByRole("button", { name: text.closePane }));
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("shows every entry on All, the notes on Notes, the changes on Activity", () => {
		renderPane({ activity: ACTIVITY });
		const tabs = screen.getByRole("tablist", { name: text.tabs.label });
		const shown = () => within(screen.getByRole("list", { name: text.history })).getAllByRole("listitem").length;
		expect(within(tabs).getByRole("tab", { name: text.tabs.all }).getAttribute("aria-selected")).toBe("true");
		expect(shown()).toBe(3);
		fireEvent.click(within(tabs).getByRole("tab", { name: text.tabs.notes }));
		expect(shown()).toBe(1);
		expect(screen.getByText("Same 502 as #104 last month?")).not.toBeNull();
		const notes = within(tabs).getByRole("tab", { name: text.tabs.notes });
		fireEvent.keyDown(notes, { key: "ArrowLeft" });
		const activity = within(tabs).getByRole("tab", { name: text.tabs.activity });
		expect(activity.getAttribute("aria-selected")).toBe("true");
		expect(document.activeElement).toBe(activity);
		expect(shown()).toBe(2);
	});

	it("opens the history scrolled to its newest entry, at the bottom", () => {
		const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
		Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 480 });
		try {
			renderPane({ activity: ACTIVITY });
			expect(screen.getByRole("tabpanel").scrollTop).toBe(480);
		} finally {
			if (height) Object.defineProperty(HTMLElement.prototype, "scrollHeight", height);
			else Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
		}
	});

	it("offers to edit and delete only one's own notes, and marks an edited one", () => {
		const mine = {
			...ACTIVITY[2],
			id: 4,
			user: { id: "u1", name: "David" },
			body: "Mine",
			editedAt: "2026-11-24T10:07:00.000Z",
		};
		renderPane({ activity: [...ACTIVITY, mine as ReportActivityEntry] });
		expect(screen.getAllByRole("button", { name: /^Edit note/ })).toHaveLength(1);
		expect(screen.getAllByRole("button", { name: /^Delete note/ })).toHaveLength(1);
		expect(screen.getAllByText(text.edited)).toHaveLength(1);
	});

	it("lets an admin delete anyone's note, not edit it", () => {
		renderPane({ activity: ACTIVITY, me: { ...ME, user: { ...ME.user, id: "u9", role: "admin" } } });
		expect(screen.queryByRole("button", { name: /^Edit note/ })).toBeNull();
		expect(screen.getAllByRole("button", { name: /^Delete note/ })).toHaveLength(1);
	});

	it("offers no note change to a reader", () => {
		const mine = { ...ACTIVITY[2], user: { id: "u1", name: "David" } };
		renderPane({ reports: "read", activity: [mine as ReportActivityEntry] });
		expect(screen.queryByRole("button", { name: /^Edit note/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /^Delete note/ })).toBeNull();
	});

	it("edits one's own note, with its mentions", async () => {
		const mine = {
			...ACTIVITY[2],
			user: { id: "u1", name: "David" },
			body: "Ask @Inès",
			mentions: [{ id: "u2", name: "Inès" }],
		};
		vi.mocked(api.patch).mockResolvedValue(mine);
		renderPane({ activity: [mine as ReportActivityEntry] });
		fireEvent.click(screen.getByRole("button", { name: /^Edit note/ }));
		const field = screen.getByRole<HTMLTextAreaElement>("combobox", { name: text.editNote });
		expect(field.value).toBe("Ask @Inès");
		fireEvent.change(field, { target: { value: "Ask @Inès today " } });
		fireEvent.click(screen.getByRole("button", { name: text.saveNote }));
		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith(`/reports/${REPORT.id}/notes/3`, {
				body: "Ask @Inès today",
				mentions: ["u2"],
			}),
		);
		await waitFor(() => expect(screen.queryByRole("combobox", { name: text.editNote })).toBeNull());
	});

	it("deletes one's own note", async () => {
		const mine = { ...ACTIVITY[2], user: { id: "u1", name: "David" } };
		vi.mocked(api.delete).mockResolvedValue(undefined);
		renderPane({ activity: [mine as ReportActivityEntry] });
		fireEvent.click(screen.getByRole("button", { name: /^Delete note/ }));
		await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`/reports/${REPORT.id}/notes/3`));
	});

	it("highlights the people a note mentions", () => {
		const note = { ...ACTIVITY[2], body: "Ask @Inès", mentions: [{ id: "u2", name: "Inès" }] };
		renderPane({ activity: [note as ReportActivityEntry] });
		expect(screen.getByText("@Inès").className).toBe("mention");
	});

	it("mentions someone who reads the project's reports, picked from the list @ opens, and sends their id", async () => {
		vi.mocked(api.post).mockResolvedValue(ACTIVITY[2]);
		renderPane();
		const field = screen.getByRole<HTMLTextAreaElement>("combobox", { name: text.addNote });
		fireEvent.change(field, { target: { value: "Ask @i", selectionStart: 6, selectionEnd: 6 } });
		const list = screen.getByRole("listbox", { name: text.mentionList });
		expect(
			within(list)
				.getAllByRole("option")
				.map((option) => option.textContent),
		).toEqual(["David", "Inès", "Iris"]);
		fireEvent.keyDown(field, { key: "ArrowDown" });
		fireEvent.keyDown(field, { key: "Enter" });
		expect(field.value).toBe("Ask @Inès ");
		expect(screen.queryByRole("listbox", { name: text.mentionList })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: text.addNoteSubmit }));
		await waitFor(() =>
			expect(api.post).toHaveBeenCalledWith(`/reports/${REPORT.id}/notes`, { body: "Ask @Inès", mentions: ["u2"] }),
		);
	});

	it("closes the mention list with Escape, kept from the pane", () => {
		renderPane();
		const field = screen.getByRole("combobox", { name: text.addNote });
		fireEvent.change(field, { target: { value: "@", selectionStart: 1, selectionEnd: 1 } });
		expect(screen.getByRole("listbox", { name: text.mentionList })).not.toBeNull();
		const escapeKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
		act(() => {
			field.dispatchEvent(escapeKey);
		});
		expect(escapeKey.defaultPrevented).toBe(true);
		expect(screen.queryByRole("listbox", { name: text.mentionList })).toBeNull();
	});
});

describe("what retention or an erasure removed", () => {
	it("says the e-mail and the screenshot were removed by the retention", () => {
		renderPane({
			report: {
				...REPORT,
				reporterEmail: null,
				reporterEmailRemovedAt: "2026-11-20T03:00:00.000Z",
				hasScreenshot: false,
				screenshotRemovedAt: "2026-11-20T03:00:00.000Z",
			},
		});
		expect(screen.getByText(text.emailRemoved, { exact: false })).not.toBeNull();
		expect(screen.queryByText(text.anonymous, { exact: false })).toBeNull();
		expect(screen.getByText(text.screenshotRemoved)).not.toBeNull();
	});

	it("says a screenshot whose file is gone is no longer available, without an image", () => {
		renderPane({ report: { ...REPORT, hasScreenshot: true, screenshotMissing: true } });
		expect(screen.getByText(text.screenshotMissing)).not.toBeNull();
		expect(screen.queryByRole("img")).toBeNull();
	});

	it("shows a banner on an anonymised report", () => {
		renderPane({
			report: {
				...REPORT,
				description: "Erased at the reporter's request",
				reporterEmail: null,
				anonymisedAt: "2026-11-25T10:00:00.000Z",
			},
		});
		const banner = screen.getByRole("note");
		expect(banner.textContent).toContain("Erased at the reporter's request on");
		expect(screen.queryByText(text.anonymous, { exact: false })).toBeNull();
	});

	it("shows only the page's origin and the widget version of an anonymised report, not removed facts", () => {
		renderPane({
			report: {
				...REPORT,
				description: "Erased at the reporter's request",
				pageUrl: "https://shop.example.com",
				context: {
					...REPORT.context,
					url: "https://shop.example.com",
					title: "",
					locale: "",
					timezone: "",
					user_agent: "",
					viewport: "",
				},
				anonymisedAt: "2026-11-25T10:00:00.000Z",
			},
		});

		const facts = document.querySelector<HTMLElement>("dl.facts");
		expect(
			within(facts as HTMLElement)
				.getAllByRole("term")
				.map((term) => term.textContent),
		).toEqual([text.facts.page, text.facts.widget]);
		expect(screen.queryByText(text.facts.wholePage)).toBeNull();
		expect(screen.queryByRole("heading", { name: text.browserLog })).toBeNull();
		expect(screen.queryByText(text.nothingLogged)).toBeNull();
	});
});
