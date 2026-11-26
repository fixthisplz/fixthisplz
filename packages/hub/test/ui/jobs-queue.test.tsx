// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobEntry, JobList } from "../../src/shared/jobs.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { JobsQueue } from "../../src/ui/pages/settings/JobsQueue.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), patch: vi.fn(), post: vi.fn() },
}));

const text = messages.jobs;
const job = (id: number, state: JobEntry["state"], summary: JobEntry["summary"]): JobEntry => ({
	id,
	kind: summary.kind === "email" ? "email" : "webhook",
	state,
	summary,
	attempts: state === "pending" ? 0 : 3,
	maxAttempts: 6,
	lastError: state === "dead" ? "SMTP 550" : null,
	nextAttemptAt: state === "dead" ? null : "2026-11-26T10:00:00.000Z",
	createdAt: "2026-11-26T09:00:00.000Z",
	failedAt: state === "dead" ? "2026-11-26T09:30:00.000Z" : null,
});
const DEAD = job(3, "dead", { kind: "email", template: "assigned", recipient: "Ada" });
const PENDING = job(2, "pending", { kind: "webhook", format: "slack", project: "Shop", event: "report.created" });
const LIST: JobList = {
	counts: { pending: 1, running: 0, retrying: 0, dead: 1 },
	jobs: [DEAD, PENDING],
	next: null,
	recurring: [{ id: 1, kind: "maintenance", state: "pending", nextRunAt: "2026-11-27T03:00:00.000Z", lastError: null }],
};

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path.startsWith("/jobs?state=dead")) return { ...LIST, jobs: [DEAD] };
		if (path.startsWith("/jobs")) return LIST;
		return new Promise(() => {});
	});
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderQueue(path = "/settings/jobs") {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const router = createMemoryRouter([{ path: "/settings/jobs", Component: JobsQueue }], { initialEntries: [path] });
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return router;
}

const counter = (state: keyof typeof text.states, count: number) =>
	screen.findByRole("button", { name: text.countLabel(text.states[state], count) });

describe("JobsQueue", () => {
	it("lists the jobs with a summary free of secrets, their attempts and last error", async () => {
		renderQueue();
		const table = await screen.findByRole("table", { name: text.title });
		expect(table.textContent).toContain("E-mail · Assigned → Ada");
		expect(table.textContent).toContain("Webhook Slack · Shop · report.created");
		expect(table.textContent).toContain(text.attemptsOf(3, 6));
		expect(table.textContent).toContain("SMTP 550");
		// The last column holds Retry now or Cancel: its header names both.
		expect(within(table).getAllByRole("columnheader").at(-1)?.textContent).toBe(text.actions);
		const recurring = screen.getByRole("table", { name: text.recurringTitle });
		expect(recurring.textContent).toContain(text.kinds.maintenance);
	});

	it("filters by a counter, pressed, into the address; pressed again, it clears", async () => {
		const router = renderQueue();
		const dead = await counter("dead", 1);
		expect(dead.getAttribute("aria-pressed")).toBe("false");

		fireEvent.click(dead);
		await waitFor(() => expect(router.state.location.search).toBe("?state=dead"));
		await waitFor(() => expect(api.get).toHaveBeenCalledWith("/jobs?state=dead"));
		expect((await counter("dead", 1)).getAttribute("aria-pressed")).toBe("true");

		fireEvent.click(await counter("dead", 1));
		await waitFor(() => expect(router.state.location.search).toBe(""));
	});

	it("filters by kind from the address", async () => {
		renderQueue("/settings/jobs?kind=email");
		await screen.findByRole("table", { name: text.title });
		expect(api.get).toHaveBeenCalledWith("/jobs?kind=email");
	});

	it("offers Retry now on dead jobs and Cancel on pending ones only", async () => {
		vi.mocked(api.post).mockResolvedValue({ job: { ...DEAD, state: "pending" } });
		renderQueue();
		const retry = await screen.findByRole("button", { name: text.retryLabel("E-mail · Assigned → Ada") });
		expect(screen.queryByRole("button", { name: text.cancelLabel("E-mail · Assigned → Ada") })).toBeNull();
		expect(
			screen.getByRole("button", { name: text.cancelLabel("Webhook Slack · Shop · report.created") }),
		).not.toBeNull();
		expect(screen.queryByRole("button", { name: text.retryLabel("Webhook Slack · Shop · report.created") })).toBeNull();

		fireEvent.click(retry);

		await waitFor(() => expect(api.post).toHaveBeenCalledWith("/jobs/3/retry"));
	});

	it("says a job changed meanwhile when the hub answers hub_job_state", async () => {
		vi.mocked(api.post).mockRejectedValue(new ApiError(409, "hub_job_state", "Changed"));
		renderQueue();
		fireEvent.click(
			await screen.findByRole("button", { name: text.cancelLabel("Webhook Slack · Shop · report.created") }),
		);
		const table = screen.getByRole("table", { name: text.title });
		expect(await within(table).findByText(messages.errors.hub_job_state)).not.toBeNull();
	});

	it("says when no job matches", async () => {
		vi.mocked(api.get).mockResolvedValue({ ...LIST, jobs: [], recurring: [] });
		renderQueue("/settings/jobs?state=running");
		expect(await screen.findByText(text.emptyFiltered)).not.toBeNull();
	});
});
