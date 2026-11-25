// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import { MAX_STATUSES } from "../../src/shared/limits.js";
import type { Priority, Status } from "../../src/shared/reports.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { TrackerPage } from "../../src/ui/pages/TrackerPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const text = messages.tracker;

const status = (key: string, position: number, fields: Partial<Status> = {}): Status => ({
	key,
	label: null,
	color: "purple",
	position,
	isDone: false,
	isLocked: false,
	...fields,
});
const STATUSES: Status[] = [
	status("new", 0, { isLocked: true }),
	status("seen", 1, { isLocked: true }),
	status("confirmed", 2, { color: "orange" }),
	status("fixed", 3, { color: "green", isDone: true }),
];
const PRIORITIES: Priority[] = [
	{ key: "low", label: null, color: "grey", position: 0, isDefault: false },
	{ key: "normal", label: null, color: "purple", position: 1, isDefault: true },
	{ key: "high", label: "Urgent", color: "red", position: 2, isDefault: false },
];
const ADMIN: Me = { user: { id: "u1", name: "Ada", email: "ada@example.com", role: "admin" }, csrfToken: "t" };

let statuses = STATUSES;

beforeEach(() => {
	statuses = STATUSES;
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/statuses") return { statuses };
		if (path === "/priorities") return { priorities: PRIORITIES };
		throw new Error(`Unexpected GET ${path}`);
	});
	vi.mocked(api.post).mockResolvedValue(status("waiting", 4));
	vi.mocked(api.patch).mockResolvedValue(STATUSES[3]);
	vi.mocked(api.put).mockImplementation(async (_path: string, body: unknown) => {
		const { keys } = body as { keys: string[] };
		statuses = keys.flatMap((key) => statuses.filter((entry) => entry.key === key));
		return { statuses };
	});
	vi.mocked(api.delete).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderPage(me: Me = ADMIN) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, me);
	const router = createMemoryRouter(
		[
			{ path: "/settings/tracker", element: <TrackerPage /> },
			{ path: "/projects", element: <p>Projects</p> },
		],
		{ initialEntries: ["/settings/tracker"] },
	);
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

describe("TrackerPage", () => {
	it("sends a member to the projects", async () => {
		const { router } = renderPage({ ...ADMIN, user: { ...ADMIN.user, role: "member" } });
		await waitFor(() => expect(router.state.location.pathname).toBe("/projects"));
	});

	it("lists the statuses in board order, marking done and locked ones; locked ones cannot be deleted", async () => {
		renderPage();
		const list = await statusList();
		expect(names(list)).toEqual(["New", "Seen", "Confirmed", "Fixed"]);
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
			expect(api.post).toHaveBeenCalledWith("/statuses", {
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
			expect(api.patch).toHaveBeenCalledWith("/statuses/fixed", { label: "Shipped", color: "green", isDone: true }),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

		fireEvent.click(within(list).getByRole("button", { name: text.editLabel("Fixed") }));
		dialog = screen.getByRole("dialog", { name: text.editTitle("Fixed") });
		fireEvent.change(within(dialog).getByRole("textbox", { name: messages.fields.name }), { target: { value: " " } });
		fireEvent.click(within(dialog).getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.patch).toHaveBeenLastCalledWith("/statuses/fixed", { label: null, color: "green", isDone: true }),
		);
	});

	it("never offers to make a locked status done", async () => {
		renderPage();
		const list = await statusList();
		fireEvent.click(within(list).getByRole("button", { name: text.editLabel("New") }));
		const dialog = screen.getByRole("dialog", { name: text.editTitle("New") });
		expect(within(dialog).queryByRole("checkbox", { name: text.statuses.isDone })).toBeNull();
		fireEvent.click(within(dialog).getByRole("button", { name: text.save }));
		await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/statuses/new", { label: null, color: "purple" }));
	});

	it("moves a status up at once, keeps the focus on the button and says where it went", async () => {
		renderPage();
		const list = await statusList();
		const up = within(list).getByRole("button", { name: text.moveUp("Fixed") });
		up.focus();
		fireEvent.click(up);
		await waitFor(() => expect(names(list)).toEqual(["New", "Seen", "Fixed", "Confirmed"]));
		await waitFor(() =>
			expect(api.put).toHaveBeenCalledWith("/statuses/order", { keys: ["new", "seen", "fixed", "confirmed"] }),
		);
		expect(screen.getByText(text.moved("Fixed", 3, 4))).not.toBeNull();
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
		await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/statuses/confirmed", { moveTo: "fixed" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("keeps the focus in the list once a status is deleted, on the next one", async () => {
		vi.mocked(api.delete).mockImplementation(async (path: string) => {
			statuses = statuses.filter(({ key }) => `/statuses/${key}` !== path);
		});
		renderPage();
		const list = await statusList();
		fireEvent.click(within(list).getByRole("button", { name: text.deleteLabel("Confirmed") }));
		const dialog = screen.getByRole("dialog", { name: text.deleteTitle("Confirmed") });

		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));

		await waitFor(() => expect(names(list)).toEqual(["New", "Seen", "Fixed"]));
		await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe(text.editLabel("Fixed")));
	});

	it("focuses the one before when the last status is deleted", async () => {
		vi.mocked(api.delete).mockImplementation(async (path: string) => {
			statuses = statuses.filter(({ key }) => `/statuses/${key}` !== path);
		});
		renderPage();
		const list = await statusList();
		fireEvent.click(within(list).getByRole("button", { name: text.deleteLabel("Fixed") }));
		const dialog = screen.getByRole("dialog", { name: text.deleteTitle("Fixed") });

		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));

		await waitFor(() => expect(names(list)).toEqual(["New", "Seen", "Confirmed"]));
		await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe(text.editLabel("Confirmed")));
	});

	it("marks the default priority, and makes another one the default", async () => {
		renderPage();
		const list = await priorityList();
		expect(names(list)).toEqual(["Low", "Normal", "Urgent"]);
		expect((within(list).getAllByRole("listitem")[1] as HTMLElement).textContent).toContain(text.priorities.default);
		fireEvent.click(within(list).getByRole("button", { name: text.editLabel("Urgent") }));
		const dialog = screen.getByRole("dialog", { name: text.editTitle("Urgent") });
		fireEvent.click(within(dialog).getByRole("checkbox", { name: text.priorities.isDefault }));
		fireEvent.click(within(dialog).getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith("/priorities/high", { label: "Urgent", color: "red", isDefault: true }),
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
			expect(api.delete).toHaveBeenCalledWith("/priorities/normal", { moveTo: "high", newDefault: "low" }),
		);
	});

	it("does not ask for a new default when deleting another priority", async () => {
		renderPage();
		const list = await priorityList();
		fireEvent.click(within(list).getByRole("button", { name: text.deleteLabel("Low") }));
		const dialog = screen.getByRole("dialog", { name: text.deleteTitle("Low") });
		expect(within(dialog).queryByRole("combobox", { name: text.priorities.newDefault })).toBeNull();
		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));
		await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/priorities/low", { moveTo: "normal" }));
	});
});
