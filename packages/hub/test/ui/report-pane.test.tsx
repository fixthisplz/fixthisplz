// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../../src/shared/projects.js";
import type { Priority, ReportDetail, Status } from "../../src/shared/reports.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { queryKeys } from "../../src/ui/query-client.js";
import { ReportPane } from "../../src/ui/ReportPane.js";

// Every request stays pending: the cache below is all the pane gets, and a write never settles.
vi.mock("../../src/ui/api.js", async (original) => {
	const pending = () => new Promise<never>(() => {});
	return { ...(await original()), api: { get: vi.fn(pending), post: vi.fn(pending), patch: vi.fn(pending) } };
});

afterEach(cleanup);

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

function renderPane() {
	const client = new QueryClient();
	client.setQueryData(queryKeys.projects, { projects: [PROJECT] });
	client.setQueryData(queryKeys.statuses, { statuses: STATUSES });
	client.setQueryData(queryKeys.priorities, { priorities: PRIORITIES });
	client.setQueryData(queryKeys.report(REPORT.id), REPORT);
	client.setQueryData(queryKeys.reportActivity(REPORT.id), { activity: [] });
	render(
		<QueryClientProvider client={client}>
			<ReportPane reportId={REPORT.id} />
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
});
