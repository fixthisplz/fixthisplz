// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NotificationPrefs } from "../../src/shared/notifications.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { NotificationsTopic } from "../../src/ui/pages/profile/NotificationsTopic.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), put: vi.fn() },
}));

const text = messages.profile.notifications;

const PREFS: NotificationPrefs = {
	emailEnabled: true,
	choices: {
		newReports: { hub: true, email: false },
		assigned: { hub: true, email: true },
		mentioned: { hub: true, email: true },
		statusChanged: { hub: true, email: false },
	},
	projects: [
		{ projectId: 3, name: "Blog", color: "green", hub: null, email: null },
		{ projectId: 1, name: "Shop", color: "orange", hub: false, email: true },
	],
};

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderTopic(prefs: NotificationPrefs = PREFS) {
	vi.mocked(api.get).mockResolvedValue(prefs);
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={client}>
			<NotificationsTopic />
		</QueryClientProvider>,
	);
}

const choice = (event: keyof typeof text.events, channel: "hub" | "email") =>
	screen.findByRole("checkbox", {
		name: text.choiceLabel(text.events[event], text[channel]),
	}) as Promise<HTMLInputElement>;
const projectChoice = (project: string, channel: "hub" | "email") =>
	screen.getByRole("combobox", { name: text.projectLabel(project, text[channel]) });

describe("Profile → Notifications", () => {
	it("shows each event in the hub and by e-mail, and each project's new reports on both channels", async () => {
		renderTopic();

		expect((await choice("newReports", "hub")).checked).toBe(true);
		expect((await choice("newReports", "email")).checked).toBe(false);
		expect((await choice("statusChanged", "hub")).checked).toBe(true);
		expect((await choice("statusChanged", "email")).checked).toBe(false);
		const table = screen.getByRole("table", { name: text.tableLabel });
		expect(
			within(table)
				.getAllByRole("columnheader")
				.map((cell) => cell.textContent),
		).toEqual([text.event, text.hub, text.email]);
		expect(projectChoice("Blog", "hub").textContent).toContain(text.follow);
		expect(projectChoice("Shop", "hub").textContent).toContain(text.off);
		expect(projectChoice("Shop", "email").textContent).toContain(text.on);
		expect(screen.queryByText(text.emailOff)).toBeNull();
		expect(api.get).toHaveBeenCalledWith("/me/notifications");
	});

	it("saves every choice at once when one changes, without a Save button", async () => {
		renderTopic();
		vi.mocked(api.put).mockImplementation(async (_path, body) => ({ ...PREFS, ...(body as object) }));

		fireEvent.click(await choice("statusChanged", "email"));

		await waitFor(() =>
			expect(api.put).toHaveBeenCalledWith("/me/notifications", {
				choices: { ...PREFS.choices, statusChanged: { hub: true, email: true } },
				projects: [
					{ projectId: 3, hub: null, email: null },
					{ projectId: 1, hub: false, email: true },
				],
			}),
		);
		expect((await choice("statusChanged", "email")).checked).toBe(true);
		expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
	});

	it("saves a project's choice on one channel", async () => {
		renderTopic();
		vi.mocked(api.put).mockImplementation(async (_path, body) => ({ ...PREFS, ...(body as object) }));
		await choice("newReports", "hub");

		fireEvent.click(projectChoice("Blog", "hub"));
		fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: text.off }));

		await waitFor(() =>
			expect(api.put).toHaveBeenCalledWith("/me/notifications", {
				choices: PREFS.choices,
				projects: [
					{ projectId: 3, hub: false, email: null },
					{ projectId: 1, hub: false, email: true },
				],
			}),
		);
	});

	it("puts a choice back and says why when the hub refuses", async () => {
		renderTopic();
		vi.mocked(api.put).mockRejectedValue(new ApiError(400, "hub_invalid_request", "no"));

		fireEvent.click(await choice("mentioned", "hub"));

		expect(await screen.findByText(messages.errors.hub_invalid_request)).not.toBeNull();
		await waitFor(async () => expect((await choice("mentioned", "hub")).checked).toBe(true));
	});

	it("without e-mail, says so and disables the e-mail column, the hub column still working", async () => {
		renderTopic({ ...PREFS, emailEnabled: false });

		expect(await screen.findByText(text.emailOff)).not.toBeNull();
		expect((await choice("assigned", "email")).disabled).toBe(true);
		expect((await choice("assigned", "hub")).disabled).toBe(false);
		expect((projectChoice("Shop", "email") as HTMLButtonElement).disabled).toBe(true);
		expect((projectChoice("Shop", "hub") as HTMLButtonElement).disabled).toBe(false);
	});

	it("explains that no project is listed when the person reads none", async () => {
		renderTopic({ ...PREFS, projects: [] });

		expect(await screen.findByText(text.noProjects)).not.toBeNull();
	});
});
