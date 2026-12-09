// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import type { Project } from "../../src/shared/projects.js";
import type { ReportDetail } from "../../src/shared/reports.js";
import { messages } from "../../src/ui/messages.js";
import { queryKeys } from "../../src/ui/query-client.js";
import { ReportBrowser } from "../../src/ui/ReportBrowser.js";
import { Select } from "../../src/ui/Select.js";

// Every request stays pending: the cache below is all the screen gets.
vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: {
		get: () => new Promise(() => {}),
		post: () => new Promise(() => {}),
		patch: () => new Promise(() => {}),
		delete: () => new Promise(() => {}),
	},
}));

afterEach(cleanup);

const PROJECT: Project = {
	id: 1,
	name: "Shop",
	color: "purple",
	createdAt: "2026-11-24T10:00:00.000Z",
	archivedAt: null,
	rights: { reports: "read", settings: "none", notifications: "none" },
	key: null,
	masking: null,
	widgetDisplay: null,
};
const ME: Me = {
	user: { id: "u1", name: "Ada", email: "ada@example.com", role: "member", language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required: false },
	tips: { enabled: false },
};
const detail = (id: number): ReportDetail => ({
	id,
	projectId: 1,
	number: id,
	createdAt: "2026-11-24T10:00:00.000Z",
	description: `Report ${id} description`,
	pageUrl: "https://shop.example.com/",
	context: {
		schema_version: 1,
		widget_version: "0.1.0",
		url: "https://shop.example.com/",
		title: "Shop",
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
	priority: "normal",
	assigneeId: null,
	seenAt: null,
	statusChangedAt: null,
	doneAt: null,
	screenshotRemovedAt: null,
	reporterEmailRemovedAt: null,
	anonymisedAt: null,
	screenshotMissing: false,
});

function renderBrowser(
	path = "/reports/1?project=1",
	{ invite, closeOnClickOutside }: { invite?: string; closeOnClickOutside?: boolean } = {},
) {
	const client = new QueryClient();
	if (closeOnClickOutside !== undefined) {
		client.setQueryData(queryKeys.preferences, { closeReportOnClickOutside: closeOnClickOutside });
	}
	client.setQueryData(queryKeys.me, ME);
	client.setQueryData(queryKeys.projects, { projects: [PROJECT] });
	client.setQueryData(queryKeys.statuses, { statuses: [] });
	client.setQueryData(queryKeys.priorities, { priorities: [] });
	for (const id of [1, 2]) {
		client.setQueryData(queryKeys.report(id), detail(id));
		client.setQueryData(queryKeys.reportActivity(id), { activity: [] });
	}
	const element = (
		<ReportBrowser
			title="Reports"
			basePath="/reports"
			search="?project=1"
			backLabel="Back"
			invite={invite}
			filters={<Select label="Sort" value="a" options={[{ value: "a", label: "A" }]} onChange={() => {}} />}
		>
			<ul>
				{[1, 2].map((id) => (
					<li key={id}>
						<Link to={`/reports/${id}?project=1`} data-report={id}>
							Row {id}
						</Link>
					</li>
				))}
			</ul>
			<p>Outside text</p>
			<Link to="/inbox">Elsewhere</Link>
		</ReportBrowser>
	);
	const router = createMemoryRouter(
		[
			{ path: "/reports/:reportId?", element },
			{ path: "/inbox", element: <p>Inbox page</p> },
		],
		{ initialEntries: [path] },
	);
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return router;
}

const pane = () => screen.queryByRole("article");
const row = (id: number) => screen.getByRole("link", { name: `Row ${id}` });
const where = (router: ReturnType<typeof renderBrowser>) =>
	`${router.state.location.pathname}${router.state.location.search}`;

describe("ReportBrowser", () => {
	it("shows the invite in the right-hand area while no report is open", () => {
		renderBrowser("/reports?project=1", { invite: messages.reportList.chooseReport });
		expect(pane()).toBeNull();
		expect(document.querySelector(".inbox-report")?.textContent).toBe(messages.reportList.chooseReport);
		expect(document.querySelector(".inbox")?.hasAttribute("data-open")).toBe(false);
	});

	it("gives the rows the whole width while no report is open without an invite", () => {
		renderBrowser("/reports?project=1");
		expect(pane()).toBeNull();
		expect(document.querySelector(".inbox-report")).toBeNull();
		expect(document.querySelector(".inbox")?.hasAttribute("data-open")).toBe(false);
	});

	it("puts the open report in place of the invite", () => {
		renderBrowser("/reports/1?project=1", { invite: messages.reportList.chooseReport });
		expect(pane()).not.toBeNull();
		expect(screen.queryByText(messages.reportList.chooseReport)).toBeNull();
	});

	it("closes the report with its close button, the focus back on its row", async () => {
		const router = renderBrowser();
		fireEvent.click(screen.getByRole("button", { name: messages.report.closePane }));
		await vi.waitFor(() => expect(where(router)).toBe("/reports?project=1"));
		expect(pane()).toBeNull();
		expect(document.activeElement).toBe(row(1));
	});

	it("closes the report with Escape", async () => {
		const router = renderBrowser();
		fireEvent.keyDown(document.body, { key: "Escape" });
		await vi.waitFor(() => expect(where(router)).toBe("/reports?project=1"));
		expect(document.activeElement).toBe(row(1));
	});

	it("keeps the report open when Escape closes an open list first", () => {
		const router = renderBrowser();
		const sort = screen.getByRole("combobox", { name: "Sort" });
		sort.focus();
		fireEvent.keyDown(sort, { key: "ArrowDown" });
		fireEvent.keyDown(sort, { key: "Escape" });
		expect(where(router)).toBe("/reports/1?project=1");
		expect(pane()).not.toBeNull();
	});

	it("keeps the report open on a click outside it while the preference is off", () => {
		const router = renderBrowser("/reports/1?project=1", { closeOnClickOutside: false });
		fireEvent.click(screen.getByText("Outside text"));
		expect(where(router)).toBe("/reports/1?project=1");
		expect(pane()).not.toBeNull();
	});

	it("keeps the report open on a click outside it until the hub gives the preference", () => {
		const router = renderBrowser();
		fireEvent.click(screen.getByText("Outside text"));
		expect(where(router)).toBe("/reports/1?project=1");
	});

	it("closes the report on a click outside it, not on a click inside, once the preference is on", async () => {
		const router = renderBrowser("/reports/1?project=1", { closeOnClickOutside: true });
		fireEvent.click(screen.getByText("Report 1 description"));
		expect(where(router)).toBe("/reports/1?project=1");
		fireEvent.click(screen.getByText("Outside text"));
		await vi.waitFor(() => expect(where(router)).toBe("/reports?project=1"));
	});

	it("follows a link clicked outside the report instead of taking the user back to the list", async () => {
		const router = renderBrowser("/reports/1?project=1", { closeOnClickOutside: true });
		fireEvent.click(screen.getByRole("link", { name: "Elsewhere" }));
		await vi.waitFor(() => expect(where(router)).toBe("/inbox"));
	});

	it("switches to another report on a click on its row, without closing", async () => {
		const router = renderBrowser("/reports/1?project=1", { closeOnClickOutside: true });
		fireEvent.click(row(2));
		await vi.waitFor(() => expect(where(router)).toBe("/reports/2?project=1"));
		expect(await screen.findByText("Report 2 description")).not.toBeNull();
	});
});
