// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import { MAX_STATUSES } from "../../src/shared/limits.js";
import type { Project } from "../../src/shared/projects.js";
import type { Priority, Status } from "../../src/shared/reports.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { TrackerTopic } from "../../src/ui/pages/project/TrackerTopic.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const text = messages.tracker;

const status = (key: string, position: number, fields: Partial<Status> = {}): Status => ({
	projectId: 1,
	key,
	label: null,
	color: "purple",
	position,
	isDone: false,
	isLocked: false,
	isResolved: false,
	...fields,
});
const STATUSES: Status[] = [
	status("new", 0, { isLocked: true }),
	status("seen", 1, { isLocked: true }),
	status("confirmed", 2, { color: "orange" }),
	status("fixed", 3, { color: "green", isDone: true, isResolved: true }),
	status("wont_fix", 4, { color: "red", isDone: true }),
];
// Another project's lists, which this project's page never shows.
const OTHER: Status[] = [status("new", 0, { projectId: 2, isLocked: true }), status("shipped", 1, { projectId: 2 })];
const PRIORITIES: Priority[] = [
	{ projectId: 1, key: "low", label: null, color: "grey", position: 0, isDefault: false },
	{ projectId: 1, key: "normal", label: null, color: "purple", position: 1, isDefault: true },
	{ projectId: 1, key: "high", label: "Urgent", color: "red", position: 2, isDefault: false },
	{ projectId: 2, key: "board", label: "Board", color: "red", position: 0, isDefault: true },
];
const PROJECT: Project = {
	id: 1,
	name: "Shop",
	color: "purple",
	createdAt: "2026-11-24T10:00:00.000Z",
	archivedAt: null,
	rights: { reports: "write", settings: "write", notifications: "write" },
	key: null,
	masking: null,
	widgetDisplay: null,
};
const ADMIN: Me = {
	user: { id: "u1", name: "Ada", email: "ada@example.com", role: "admin", language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required: false },
	tips: { enabled: false },
};

let statuses = STATUSES;

beforeEach(() => {
	statuses = STATUSES;
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/statuses") return { statuses: [...statuses, ...OTHER] };
		if (path === "/priorities") return { priorities: PRIORITIES };
		throw new Error(`Unexpected GET ${path}`);
	});
	vi.mocked(api.post).mockResolvedValue(status("waiting", 4));
	vi.mocked(api.patch).mockResolvedValue(STATUSES[3]);
	vi.mocked(api.put).mockImplementation(async (_path: string, body: unknown) => {
		const { keys } = body as { keys: string[] };
		statuses = keys.flatMap((key) => statuses.filter((entry) => entry.key === key));
		return { statuses: [...statuses, ...OTHER] };
	});
	vi.mocked(api.delete).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderPage() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, ADMIN);
	const router = createMemoryRouter([{ path: "/projects/1/tracker", element: <TrackerTopic project={PROJECT} /> }], {
		initialEntries: ["/projects/1/tracker"],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return { router };
}

const statusList = () => screen.findByRole("list", { name: text.statuses.title });
const priorityList = () => screen.findByRole("list", { name: text.priorities.title });
const names = (list: HTMLElement) =>
	within(list)
		.getAllByRole("listitem")
		.map((item) => item.querySelector(".tracker-name")?.textContent);

async function pick(scope: HTMLElement, label: string, option: string) {
	fireEvent.click(within(scope).getByRole("combobox", { name: label }));
	fireEvent.click(await within(scope).findByRole("option", { name: option }));
}

describe("TrackerTopic", () => {
	it("lists the project's own statuses in board order, marking done and locked ones; locked ones cannot be deleted", async () => {
		renderPage();
		const list = await statusList();
		expect(names(list)).toEqual(["New", "Seen", "Confirmed", "Fixed", "Won't fix"]);
		expect(names(await priorityList())).toEqual(["Low", "Normal", "Urgent"]);
		const fixed = within(list).getAllByRole("listitem")[3] as HTMLElement;
		expect(fixed.textContent).toContain(text.done);
		const seen = within(list).getAllByRole("listitem")[1] as HTMLElement;
		expect(seen.textContent).toContain(text.locked);
		expect(within(seen).queryByRole("button", { name: text.deleteLabel("Seen") })).toBeNull();
		expect(within(fixed).getByRole("button", { name: text.deleteLabel("Fixed") })).not.toBeNull();
	});

	it("adds a status with its name, colour and done flag", async () => {
		renderPage();
		await statusList();
		fireEvent.click(screen.getByRole("button", { name: text.statuses.add }));
		const dialog = screen.getByRole("dialog", { name: text.statuses.addTitle });
		fireEvent.change(within(dialog).getByRole("textbox", { name: messages.fields.name }), {
			target: { value: "Waiting for the client" },
		});
		fireEvent.click(within(dialog).getByRole("radio", { name: messages.colors.names.orange }));
		fireEvent.click(within(dialog).getByRole("checkbox", { name: text.statuses.isDone }));
		fireEvent.click(within(dialog).getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.post).toHaveBeenCalledWith("/projects/1/statuses", {
				label: "Waiting for the client",
				color: "orange",
				isDone: true,
			}),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("offers no more statuses once the hub has the most it holds", async () => {
		statuses = Array.from({ length: MAX_STATUSES }, (_, index) => status(`s${index}`, index));
		renderPage();
		await statusList();
		const add = screen.getByRole("button", { name: text.statuses.add });
		expect(add.getAttribute("aria-disabled")).toBe("true");
		fireEvent.click(add);
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(screen.getByText(text.statuses.full)).not.toBeNull();
	});

	it("renames a status, and an emptied name gives back the dashboard's own one", async () => {
		renderPage();
		const list = await statusList();
		fireEvent.click(within(list).getByRole("button", { name: text.editLabel("Fixed") }));
		let dialog = screen.getByRole("dialog", { name: text.editTitle("Fixed") });
		const name = within(dialog).getByRole("textbox", { name: messages.fields.name });
		fireEvent.change(name, { target: { value: "Shipped" } });
		fireEvent.click(within(dialog).getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith("/projects/1/statuses/fixed", { label: "Shipped", color: "green" }),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		fireEvent.click(within(list).getByRole("button", { name: text.editLabel("Fixed") }));
		dialog = screen.getByRole("dialog", { name: text.editTitle("Fixed") });
		fireEvent.change(within(dialog).getByRole("textbox", { name: messages.fields.name }), { target: { value: " " } });
		fireEvent.click(within(dialog).getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.patch).toHaveBeenLastCalledWith("/projects/1/statuses/fixed", { label: null, color: "green" }),
		);
	});

	it("never offers to make a locked status done", async () => {
		renderPage();
		const list = await statusList();
		fireEvent.click(within(list).getByRole("button", { name: text.editLabel("New") }));
		const dialog = screen.getByRole("dialog", { name: text.editTitle("New") });
		expect(within(dialog).queryByRole("checkbox", { name: text.statuses.isDone })).toBeNull();
		fireEvent.click(within(dialog).getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith("/projects/1/statuses/new", { label: null, color: "purple" }),
		);
	});

	it("moves a status up at once, keeps the focus on the button and says where it went", async () => {
		renderPage();
		const list = await statusList();
		const up = within(list).getByRole("button", { name: text.moveUp("Fixed") });
		up.focus();
		fireEvent.click(up);
		await waitFor(() => expect(names(list)).toEqual(["New", "Seen", "Fixed", "Confirmed", "Won't fix"]));
		await waitFor(() =>
			expect(api.put).toHaveBeenCalledWith("/projects/1/statuses/order", {
				keys: ["new", "seen", "fixed", "confirmed", "wont_fix"],
			}),
		);
		expect(screen.getByText(text.moved("Fixed", 3, 5))).not.toBeNull();
		await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe(text.moveUp("Fixed")));
	});

	it("does not move the first status up", async () => {
		renderPage();
		const list = await statusList();
		const up = within(list).getByRole("button", { name: text.moveUp("New") });
		expect(up.getAttribute("aria-disabled")).toBe("true");
		fireEvent.click(up);
		expect(api.put).not.toHaveBeenCalled();
	});

	it("deletes a status after choosing where its reports go", async () => {
		renderPage();
		const list = await statusList();
		fireEvent.click(within(list).getByRole("button", { name: text.deleteLabel("Confirmed") }));
		const dialog = screen.getByRole("dialog", { name: text.deleteTitle("Confirmed") });
		await pick(dialog, text.moveTo, "Fixed");
		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));
		await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/projects/1/statuses/confirmed", { moveTo: "fixed" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("keeps the focus in the list once a status is deleted, on the next one", async () => {
		vi.mocked(api.delete).mockImplementation(async (path: string) => {
			statuses = statuses.filter(({ key }) => `/projects/1/statuses/${key}` !== path);
		});
		renderPage();
		const list = await statusList();
		fireEvent.click(within(list).getByRole("button", { name: text.deleteLabel("Confirmed") }));
		const dialog = screen.getByRole("dialog", { name: text.deleteTitle("Confirmed") });

		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));

		await waitFor(() => expect(names(list)).toEqual(["New", "Seen", "Fixed", "Won't fix"]));
		await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe(text.editLabel("Fixed")));
	});

	it("focuses the one before when the last status is deleted", async () => {
		vi.mocked(api.delete).mockImplementation(async (path: string) => {
			statuses = statuses.filter(({ key }) => `/projects/1/statuses/${key}` !== path);
		});
		renderPage();
		const list = await statusList();
		fireEvent.click(within(list).getByRole("button", { name: text.deleteLabel("Won't fix") }));
		const dialog = screen.getByRole("dialog", { name: text.deleteTitle("Won't fix") });

		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));

		await waitFor(() => expect(names(list)).toEqual(["New", "Seen", "Confirmed", "Fixed"]));
		await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe(text.editLabel("Fixed")));
	});

	it("marks the resolved status, and moves the flag to another one", async () => {
		renderPage();
		const list = await statusList();
		const resolved = within(list).getByRole("button", { name: text.statuses.resolvedLabel("Fixed") });
		expect(resolved.getAttribute("aria-pressed")).toBe("true");
		expect(within(list).queryByRole("button", { name: text.statuses.resolvedLabel("New") })).toBeNull();

		fireEvent.click(resolved);
		expect(api.patch).not.toHaveBeenCalled();
		const other = within(list).getByRole("button", { name: text.statuses.resolvedLabel("Won't fix") });
		expect(other.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(other);

		await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/projects/1/statuses/wont_fix", { isResolved: true }));
	});

	it("never offers to make the resolved status not done", async () => {
		renderPage();
		const list = await statusList();
		fireEvent.click(within(list).getByRole("button", { name: text.editLabel("Fixed") }));
		const dialog = screen.getByRole("dialog", { name: text.editTitle("Fixed") });

		expect(within(dialog).queryByRole("checkbox", { name: text.statuses.isDone })).toBeNull();
		expect(within(dialog).getByText(text.statuses.resolvedDoneHint)).not.toBeNull();
	});

	it("asks which status becomes resolved when deleting the resolved one, among the unlocked others", async () => {
		renderPage();
		const list = await statusList();
		fireEvent.click(within(list).getByRole("button", { name: text.deleteLabel("Fixed") }));
		const dialog = screen.getByRole("dialog", { name: text.deleteTitle("Fixed") });
		await pick(dialog, text.moveTo, "New");
		fireEvent.click(within(dialog).getByRole("combobox", { name: text.statuses.newResolved }));
		expect(
			within(dialog)
				.queryAllByRole("option")
				.map((option) => option.textContent),
		).toEqual(["Confirmed", "Won't fix"]);
		fireEvent.click(within(dialog).getByRole("option", { name: "Confirmed" }));
		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));

		await waitFor(() =>
			expect(api.delete).toHaveBeenCalledWith("/projects/1/statuses/fixed", {
				moveTo: "new",
				newResolved: "confirmed",
			}),
		);
	});

	it("marks the default priority with its chip, and moves the default to another one", async () => {
		renderPage();
		const list = await priorityList();
		expect(names(list)).toEqual(["Low", "Normal", "Urgent"]);
		const chips = ["Low", "Normal", "Urgent"].map((name) =>
			within(list).getByRole("button", { name: text.priorities.defaultLabel(name) }),
		);
		expect(chips.map((chip) => chip.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
		expect(chips.map((chip) => chip.textContent)).toEqual(Array(3).fill(text.priorities.default));

		fireEvent.click(chips[1] as HTMLElement);
		expect(api.patch).not.toHaveBeenCalled();
		fireEvent.click(chips[2] as HTMLElement);

		await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/projects/1/priorities/high", { isDefault: true }));
		expect(screen.getByText(text.priorities.defaultMoved("Urgent"))).not.toBeNull();
	});

	it("says the default or resolved flag moved only once the hub agrees", async () => {
		vi.mocked(api.patch).mockRejectedValue(new ApiError(403, "hub_forbidden", "No"));
		renderPage();
		const priorities = await priorityList();
		fireEvent.click(within(priorities).getByRole("button", { name: text.priorities.defaultLabel("Urgent") }));
		await screen.findByText(messages.errors.hub_forbidden);
		expect(screen.queryByText(text.priorities.defaultMoved("Urgent"))).toBeNull();

		const statuses = await statusList();
		fireEvent.click(within(statuses).getByRole("button", { name: text.statuses.resolvedLabel("Won't fix") }));
		await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(2));
		expect(screen.queryByText(text.statuses.resolvedMoved("Won't fix"))).toBeNull();
	});

	it("offers no Default choice when adding or editing a priority", async () => {
		renderPage();
		const list = await priorityList();
		fireEvent.click(within(list).getByRole("button", { name: text.editLabel("Urgent") }));
		const edit = screen.getByRole("dialog", { name: text.editTitle("Urgent") });
		expect(within(edit).queryByRole("checkbox")).toBeNull();
		fireEvent.click(within(edit).getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith("/projects/1/priorities/high", { label: "Urgent", color: "red" }),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		fireEvent.click(screen.getByRole("button", { name: text.priorities.add }));
		const add = screen.getByRole("dialog", { name: text.priorities.addTitle });
		expect(within(add).queryByRole("checkbox")).toBeNull();
		fireEvent.change(within(add).getByRole("textbox", { name: messages.fields.name }), {
			target: { value: "Blocker" },
		});
		fireEvent.click(within(add).getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.post).toHaveBeenCalledWith("/projects/1/priorities", { label: "Blocker", color: "purple" }),
		);
	});

	it("asks for a new default when deleting the default priority", async () => {
		renderPage();
		const list = await priorityList();
		fireEvent.click(within(list).getByRole("button", { name: text.deleteLabel("Normal") }));
		const dialog = screen.getByRole("dialog", { name: text.deleteTitle("Normal") });
		await pick(dialog, text.moveTo, "Urgent");
		await pick(dialog, text.priorities.newDefault, "Low");
		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));
		await waitFor(() =>
			expect(api.delete).toHaveBeenCalledWith("/projects/1/priorities/normal", { moveTo: "high", newDefault: "low" }),
		);
	});

	it("does not ask for a new default when deleting another priority", async () => {
		renderPage();
		const list = await priorityList();
		fireEvent.click(within(list).getByRole("button", { name: text.deleteLabel("Low") }));
		const dialog = screen.getByRole("dialog", { name: text.deleteTitle("Low") });
		expect(within(dialog).queryByRole("combobox", { name: text.priorities.newDefault })).toBeNull();
		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));
		await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/projects/1/priorities/low", { moveTo: "normal" }));
	});
});
