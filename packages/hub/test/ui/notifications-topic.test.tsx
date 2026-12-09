// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessLevel } from "../../src/shared/access.js";
import type { Me } from "../../src/shared/account.js";
import type { Project } from "../../src/shared/projects.js";
import type { Delivery, Webhook, WebhookDetail } from "../../src/shared/webhooks.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { ProjectPage } from "../../src/ui/pages/ProjectPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const text = messages.webhooks;

const WEBHOOK: Webhook = {
	id: 4,
	projectId: 1,
	urlHint: "hooks.slack.com/…/a1b2",
	format: "slack",
	events: ["report.created", "report.assigned"],
	enabled: true,
	urlLost: false,
	createdAt: "2026-11-24T10:00:00.000Z",
	lastDelivery: { state: "failed", at: "2026-11-25T10:00:00.000Z" },
};
const JSON_HOOK: Webhook = {
	...WEBHOOK,
	id: 5,
	urlHint: "ci.example.com/…/hook",
	format: "json",
	events: ["report.status_changed"],
	enabled: false,
	lastDelivery: null,
};
const DETAIL: WebhookDetail = { ...JSON_HOOK, url: "https://ci.example.com/fixthisplz/hook" };

const delivery = (id: number, fields: Partial<Delivery> = {}): Delivery => ({
	id,
	eventId: `evt_${id}`,
	event: "report.created",
	state: "succeeded",
	attempts: 1,
	createdAt: "2026-11-25T10:00:00.000Z",
	lastAttemptAt: "2026-11-25T10:00:01.000Z",
	nextAttemptAt: null,
	responseStatus: 200,
	responseMs: 42,
	responseExcerpt: "ok",
	error: null,
	...fields,
});

function project(notifications: AccessLevel): Project {
	return {
		id: 1,
		name: "Shop",
		color: "purple",
		createdAt: "2026-11-24T10:00:00.000Z",
		archivedAt: null,
		rights: { reports: "write", settings: "none", notifications },
		key: null,
		masking: null,
		widgetDisplay: null,
	};
}
const MEMBER: Me = {
	user: { id: "u2", name: "Nora", email: "nora@example.com", role: "member", language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "Acme bugs", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required: false },
	tips: { enabled: false },
};

let webhooks: Webhook[];
let level: AccessLevel;

beforeEach(() => {
	webhooks = [WEBHOOK, JSON_HOOK];
	level = "write";
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/projects/1") return project(level);
		if (path === "/projects/1/webhooks") return { webhooks };
		if (path === "/projects/1/webhooks/5") return level === "write" ? DETAIL : { ...DETAIL, url: null };
		if (path === "/projects/1/webhooks/5/secret") return { secret: "whsec_revealed" };
		return new Promise(() => {});
	});
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderPage(path: string) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, MEMBER);
	const router = createMemoryRouter(
		[
			{ path: "/projects/:id/notifications/:webhookId", Component: ProjectPage },
			{ path: "/projects/:id/:topic?", Component: ProjectPage },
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

const table = () => screen.findByRole("table", { name: messages.projects.topics.notifications });
const row = async (hint: string) => {
	const cell = within(await table()).getByText(hint);
	return cell.closest("tr") as HTMLElement;
};

describe("the project's Notifications topic", () => {
	it("is hidden without a notifications right", async () => {
		level = "none";
		const router = renderPage("/projects/1/notifications");
		await waitFor(() => expect(router.state.location.pathname).toBe("/projects/1/general"));
		const sections = await screen.findByRole("navigation", { name: messages.projects.topicsLabel });
		expect(within(sections).queryByRole("link", { name: messages.projects.topics.notifications })).toBeNull();
	});

	it("lists the webhooks read-only with notifications: read", async () => {
		level = "read";
		renderPage("/projects/1/notifications");

		const slack = await row(WEBHOOK.urlHint);
		expect(slack.textContent).toContain(text.formats.slack);
		expect(slack.textContent).toContain(`${text.eventNames["report.created"]}, ${text.eventNames["report.assigned"]}`);
		expect(slack.textContent).toContain(text.on);
		expect(slack.textContent).toContain(text.states.failed);
		const json = await row(JSON_HOOK.urlHint);
		expect(json.textContent).toContain(text.off);
		expect(json.textContent).toContain(text.noDelivery);
		expect(within(slack).getByRole("link", { name: text.deliveriesLabel(WEBHOOK.urlHint) })).not.toBeNull();
		expect(screen.getByText(text.readOnly)).not.toBeNull();
		expect(screen.queryByRole("button", { name: text.add })).toBeNull();
		expect(screen.queryByRole("button", { name: text.editLabel(WEBHOOK.urlHint) })).toBeNull();
	});

	it("says a webhook's URL was lost, so it is entered again", async () => {
		webhooks = [{ ...JSON_HOOK, urlLost: true }];
		renderPage("/projects/1/notifications");

		const lost = await row(JSON_HOOK.urlHint);
		expect(lost.textContent).toContain(text.urlLost);
	});

	it("says when there is no webhook yet", async () => {
		webhooks = [];
		renderPage("/projects/1/notifications");
		expect(await screen.findByText(text.empty)).not.toBeNull();
	});

	it("adds a webhook, shows its secret once, and tests it in place", async () => {
		const created: WebhookDetail = { ...DETAIL, enabled: true, events: ["report.created"] };
		vi.mocked(api.post).mockImplementation(async (path: string) => {
			if (path === "/projects/1/webhooks") return { webhook: created, secret: "whsec_once" };
			if (path === "/projects/1/webhooks/5/test") return { ok: true, status: 204, error: null };
			throw new Error(path);
		});
		renderPage("/projects/1/notifications");

		fireEvent.click(await screen.findByRole("button", { name: text.add }));
		const dialog = await screen.findByRole("dialog", { name: text.addTitle });
		fireEvent.change(within(dialog).getByRole("textbox", { name: new RegExp(`^${text.url}`) }), {
			target: { value: "https://ci.example.com/fixthisplz/hook" },
		});
		fireEvent.click(within(dialog).getByRole("combobox", { name: text.format }));
		fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: text.formats.json }));
		fireEvent.click(within(dialog).getByRole("checkbox", { name: text.eventNames["report.created"] }));
		fireEvent.click(within(dialog).getByRole("button", { name: text.create }));

		await waitFor(() =>
			expect(api.post).toHaveBeenCalledWith("/projects/1/webhooks", {
				url: "https://ci.example.com/fixthisplz/hook",
				format: "json",
				events: ["report.created"],
				enabled: true,
			}),
		);
		const edit = await screen.findByRole("dialog", { name: text.editTitle(created.urlHint) });
		expect(within(edit).getByText(text.created)).not.toBeNull();
		expect((within(edit).getByRole("textbox", { name: text.secretLabel }) as HTMLInputElement).value).toBe(
			"whsec_once",
		);
		expect(within(edit).getByRole("button", { name: text.copySecret })).not.toBeNull();

		fireEvent.click(within(edit).getByRole("button", { name: text.test }));
		expect(await within(edit).findByText(text.testOk(204))).not.toBeNull();
		expect(api.post).toHaveBeenCalledWith("/projects/1/webhooks/5/test");
	});

	it("refuses a webhook without an event, without asking the hub", async () => {
		renderPage("/projects/1/notifications");

		fireEvent.click(await screen.findByRole("button", { name: text.add }));
		const dialog = await screen.findByRole("dialog", { name: text.addTitle });
		fireEvent.change(within(dialog).getByRole("textbox", { name: new RegExp(`^${text.url}`) }), {
			target: { value: "https://hooks.slack.com/services/x" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: text.create }));

		expect(await within(dialog).findByText(text.eventsMissing)).not.toBeNull();
		expect(api.post).not.toHaveBeenCalled();
	});

	it("says why the hub refuses a new webhook", async () => {
		vi.mocked(api.post).mockRejectedValue(new ApiError(409, "hub_webhook_limit", "A project has at most 5 webhooks."));
		renderPage("/projects/1/notifications");

		fireEvent.click(await screen.findByRole("button", { name: text.add }));
		const dialog = await screen.findByRole("dialog", { name: text.addTitle });
		fireEvent.change(within(dialog).getByRole("textbox", { name: new RegExp(`^${text.url}`) }), {
			target: { value: "https://hooks.slack.com/services/x" },
		});
		fireEvent.click(within(dialog).getByRole("checkbox", { name: text.eventNames["report.assigned"] }));
		fireEvent.click(within(dialog).getByRole("button", { name: text.create }));

		expect(await within(dialog).findByText(messages.errors.hub_webhook_limit)).not.toBeNull();
	});

	it("changes a webhook, reveals and replaces its secret", async () => {
		vi.mocked(api.patch).mockResolvedValue({ ...DETAIL, enabled: true });
		vi.mocked(api.post).mockResolvedValue({ secret: "whsec_new" });
		renderPage("/projects/1/notifications");

		fireEvent.click(await screen.findByRole("button", { name: text.editLabel(JSON_HOOK.urlHint) }));
		const dialog = await screen.findByRole("dialog", { name: text.editTitle(JSON_HOOK.urlHint) });
		const url = (await within(dialog).findByRole("textbox", {
			name: new RegExp(`^${text.url}`),
		})) as HTMLInputElement;
		expect(url.value).toBe(DETAIL.url);

		fireEvent.click(within(dialog).getByRole("button", { name: text.reveal }));
		await waitFor(() =>
			expect((within(dialog).getByRole("textbox", { name: text.secretLabel }) as HTMLInputElement).value).toBe(
				"whsec_revealed",
			),
		);
		// The Reveal button is gone: the focus moves to the secret it revealed.
		expect(document.activeElement).toBe(within(dialog).getByRole("textbox", { name: text.secretLabel }));
		fireEvent.click(within(dialog).getByRole("button", { name: text.rotate }));
		expect(await within(dialog).findByText(text.rotated)).not.toBeNull();
		expect(api.post).toHaveBeenCalledWith("/projects/1/webhooks/5/secret");
		expect((within(dialog).getByRole("textbox", { name: text.secretLabel }) as HTMLInputElement).value).toBe(
			"whsec_new",
		);

		fireEvent.click(within(dialog).getByRole("checkbox", { name: text.enabled }));
		fireEvent.click(within(dialog).getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith("/projects/1/webhooks/5", {
				url: DETAIL.url,
				format: "json",
				events: ["report.status_changed"],
				enabled: true,
			}),
		);
		expect(await within(dialog).findByText(text.saved)).not.toBeNull();
	});

	it("shows a failed test's error in place", async () => {
		vi.mocked(api.post).mockResolvedValue({ ok: false, status: 500, error: "HTTP 500" });
		renderPage("/projects/1/notifications");

		fireEvent.click(await screen.findByRole("button", { name: text.editLabel(JSON_HOOK.urlHint) }));
		const dialog = await screen.findByRole("dialog", { name: text.editTitle(JSON_HOOK.urlHint) });
		fireEvent.click(await within(dialog).findByRole("button", { name: text.test }));

		expect(await within(dialog).findByText(text.testFailed("HTTP 500"))).not.toBeNull();
	});

	it("offers no secret for a chat webhook", async () => {
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (path === "/projects/1") return project("write");
			if (path === "/projects/1/webhooks") return { webhooks };
			if (path === "/projects/1/webhooks/4") return { ...WEBHOOK, url: "https://hooks.slack.com/services/a1b2" };
			return new Promise(() => {});
		});
		renderPage("/projects/1/notifications");

		fireEvent.click(await screen.findByRole("button", { name: text.editLabel(WEBHOOK.urlHint) }));
		const dialog = await screen.findByRole("dialog", { name: text.editTitle(WEBHOOK.urlHint) });
		await within(dialog).findByRole("textbox", { name: new RegExp(`^${text.url}`) });
		expect(within(dialog).queryByRole("button", { name: text.reveal })).toBeNull();
	});

	it("deletes a webhook once confirmed", async () => {
		vi.mocked(api.delete).mockResolvedValue(undefined);
		renderPage("/projects/1/notifications");

		fireEvent.click(await screen.findByRole("button", { name: text.deleteLabel(WEBHOOK.urlHint) }));
		const dialog = await screen.findByRole("dialog", { name: text.deleteTitle(WEBHOOK.urlHint) });
		fireEvent.click(within(dialog).getByRole("button", { name: text.deleteSubmit }));

		await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/projects/1/webhooks/4"));
		expect(await screen.findByText(text.deleted)).not.toBeNull();
	});
});

describe("a webhook's deliveries", () => {
	const deliveriesOf = (pages: Record<string, { deliveries: Delivery[]; next: string | null }>) =>
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (path === "/projects/1") return project(level);
			if (path === "/projects/1/webhooks/5") return DETAIL;
			const page = pages[path];
			if (page) return page;
			return new Promise(() => {});
		});

	it("lists them newest first with their outcome, the error or answer to open, and more on demand", async () => {
		deliveriesOf({
			"/projects/1/webhooks/5/deliveries": {
				deliveries: [
					delivery(9, {
						state: "failed",
						attempts: 6,
						responseStatus: 500,
						responseExcerpt: "boom",
						error: "HTTP 500",
					}),
					delivery(8),
				],
				next: "8",
			},
			"/projects/1/webhooks/5/deliveries?cursor=8": { deliveries: [delivery(7, { event: "test" })], next: null },
		});
		renderPage("/projects/1/notifications/5");

		const log = await screen.findByRole("table", { name: text.deliveriesLabel(JSON_HOOK.urlHint) });
		const rows = () => within(log).getAllByRole("row").slice(1);
		await waitFor(() => expect(rows()).toHaveLength(2));
		const [failed] = rows();
		expect(failed?.textContent).toContain(text.states.failed);
		expect(failed?.textContent).toContain(text.answered(500, 42));
		expect(failed?.textContent).toContain("HTTP 500");
		expect(screen.getByRole("link", { name: `← ${text.back}` }).getAttribute("href")).toBe("/projects/1/notifications");

		fireEvent.click(screen.getByRole("button", { name: text.showMore }));
		await waitFor(() => expect(rows()).toHaveLength(3));
		expect(rows()[2]?.textContent).toContain(text.eventNames.test);
		expect(screen.queryByRole("button", { name: text.showMore })).toBeNull();
	});

	it("names each cell's column, for the phone layout where the rows become blocks", async () => {
		deliveriesOf({ "/projects/1/webhooks/5/deliveries": { deliveries: [delivery(8)], next: null } });
		renderPage("/projects/1/notifications/5");

		const log = await screen.findByRole("table", { name: text.deliveriesLabel(JSON_HOOK.urlHint) });
		await waitFor(() => expect(within(log).getAllByRole("row")).toHaveLength(2));
		const labels = [...within(log).getAllByRole("cell")].map((cell) => cell.dataset.label);
		expect(labels.slice(1, 6)).toEqual([text.queued, text.state, text.answer, text.attempts, text.nextTry]);
	});

	it("redelivers a finished delivery, never a pending one", async () => {
		deliveriesOf({
			"/projects/1/webhooks/5/deliveries": {
				deliveries: [delivery(9, { state: "retrying", nextAttemptAt: "2026-11-25T10:05:00.000Z" }), delivery(8)],
				next: null,
			},
		});
		vi.mocked(api.post).mockResolvedValue({ delivery: delivery(10, { state: "pending" }) });
		renderPage("/projects/1/notifications/5");

		const log = await screen.findByRole("table", { name: text.deliveriesLabel(JSON_HOOK.urlHint) });
		await waitFor(() => expect(within(log).getAllByRole("row")).toHaveLength(3));
		const buttons = within(log).getAllByRole("button", { name: /^Redeliver/ });
		expect(buttons).toHaveLength(1);
		fireEvent.click(buttons[0] as HTMLElement);

		await waitFor(() => expect(api.post).toHaveBeenCalledWith("/projects/1/webhooks/5/deliveries/8/redeliver"));
		expect(await screen.findByText(text.redelivered)).not.toBeNull();
	});

	it("offers no redelivery with notifications: read", async () => {
		level = "read";
		deliveriesOf({ "/projects/1/webhooks/5/deliveries": { deliveries: [delivery(8)], next: null } });
		renderPage("/projects/1/notifications/5");

		const log = await screen.findByRole("table", { name: text.deliveriesLabel(JSON_HOOK.urlHint) });
		await waitFor(() => expect(within(log).getAllByRole("row")).toHaveLength(2));
		expect(within(log).queryByRole("button", { name: /^Redeliver/ })).toBeNull();
	});

	it("says so when nothing was sent yet", async () => {
		deliveriesOf({ "/projects/1/webhooks/5/deliveries": { deliveries: [], next: null } });
		renderPage("/projects/1/notifications/5");
		expect(await screen.findByText(text.deliveriesEmpty)).not.toBeNull();
	});
});
