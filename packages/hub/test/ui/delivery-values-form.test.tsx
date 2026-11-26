// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_DELIVERY_SETTINGS, DELIVERY_BOUNDS } from "../../src/shared/settings-values.js";
import { ApiError, api } from "../../src/ui/api.js";
import { DeliveryValuesForm } from "../../src/ui/DeliveryValuesForm.js";
import { messages } from "../../src/ui/messages.js";
import { DELIVERY_SECTIONS } from "../../src/ui/settings-form.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), patch: vi.fn(), post: vi.fn() },
}));

const text = messages.deliverySettings;

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/settings/delivery") return DEFAULT_DELIVERY_SETTINGS;
		return new Promise(() => {});
	});
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderForm(section: keyof typeof DELIVERY_SECTIONS) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={client}>
			<DeliveryValuesForm fields={DELIVERY_SECTIONS[section]} />
		</QueryClientProvider>,
	);
}

const field = (label: string) =>
	screen.findByRole("spinbutton", { name: new RegExp(`^${label}`) }) as Promise<HTMLInputElement>;
const help = (input: HTMLElement) =>
	(input.getAttribute("aria-describedby") ?? "")
		.split(" ")
		.map((id) => document.getElementById(id)?.textContent ?? "")
		.join(" ");
const save = () => screen.getByRole("button", { name: text.save });

describe("DeliveryValuesForm", () => {
	it("shows only the values of its section", async () => {
		renderForm("email");
		await field(text.fields.emailsPerMinute.label);
		expect(screen.getAllByRole("spinbutton")).toHaveLength(3);
		expect(help(await field(text.fields.authLinkMinutes.label))).toContain("5-1440 minutes · default 30 minutes");
		expect(screen.queryByRole("spinbutton", { name: new RegExp(`^${text.fields.maxAttempts.label}`) })).toBeNull();
	});

	it("gives every value its bounds and default, on the field and in its help", async () => {
		renderForm("jobs");
		const attempts = await field(text.fields.maxAttempts.label);
		expect(attempts.value).toBe("6");
		expect(attempts.min).toBe(String(DELIVERY_BOUNDS.maxAttempts.min));
		expect(attempts.max).toBe(String(DELIVERY_BOUNDS.maxAttempts.max));
		expect(help(attempts)).toContain("1-20 · default 6");
		expect(help(await field(text.fields.jobsRetentionDays.label))).toContain(
			"1-365 days · default 30 days · or keep forever",
		);
		expect(screen.getAllByRole("spinbutton", { name: /^Delay after attempt/ })).toHaveLength(5);
	});

	it("keeps forever: sends null for that value only", async () => {
		vi.mocked(api.patch).mockResolvedValue({ ...DEFAULT_DELIVERY_SETTINGS, jobsRetentionDays: null });
		renderForm("jobs");
		await field(text.fields.jobsRetentionDays.label);

		fireEvent.click(screen.getByRole("checkbox", { name: text.keepForeverOf(text.fields.jobsRetentionDays.label) }));
		expect((await field(text.fields.jobsRetentionDays.label)).disabled).toBe(true);
		fireEvent.click(save());

		await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/settings/delivery", { jobsRetentionDays: null }));
		expect(await screen.findByText(text.saved)).not.toBeNull();
	});

	it("adds a delay, a copy of the last one, when the attempts go up, and sends both", async () => {
		vi.mocked(api.patch).mockResolvedValue({
			...DEFAULT_DELIVERY_SETTINGS,
			maxAttempts: 7,
			retryDelaysSeconds: [60, 300, 1800, 7200, 43200, 43200],
		});
		renderForm("jobs");
		fireEvent.change(await field(text.fields.maxAttempts.label), { target: { value: "7" } });

		expect((await field(text.delayLabel(6))).value).toBe("12");
		fireEvent.click(save());

		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith("/settings/delivery", {
				maxAttempts: 7,
				retryDelaysSeconds: [60, 300, 1800, 7200, 43200, 43200],
			}),
		);
	});

	it("drops the last delays when the attempts go down", async () => {
		renderForm("jobs");
		fireEvent.change(await field(text.fields.maxAttempts.label), { target: { value: "3" } });
		expect(screen.getAllByRole("spinbutton", { name: /^Delay after attempt/ })).toHaveLength(2);
	});

	it("converts a delay typed in another unit to seconds", async () => {
		vi.mocked(api.patch).mockResolvedValue(DEFAULT_DELIVERY_SETTINGS);
		renderForm("jobs");
		fireEvent.change(await field(text.delayLabel(1)), { target: { value: "90" } });
		fireEvent.click(screen.getByRole("combobox", { name: text.delayUnitLabel(1) }));
		fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: text.units.s }));
		fireEvent.click(save());

		await waitFor(() =>
			expect(api.patch).toHaveBeenCalledWith("/settings/delivery", {
				retryDelaysSeconds: [90, 300, 1800, 7200, 43200],
			}),
		);
	});

	it("restores a value's default, moving the focus to it", async () => {
		renderForm("email");
		const perMinute = await field(text.fields.emailsPerMinute.label);
		fireEvent.change(perMinute, { target: { value: "10" } });

		fireEvent.click(screen.getByRole("button", { name: text.restoreLabel(text.fields.emailsPerMinute.label) }));

		expect(perMinute.value).toBe("60");
		expect(screen.queryByRole("button", { name: text.restoreLabel(text.fields.emailsPerMinute.label) })).toBeNull();
		expect(document.activeElement).toBe(perMinute);
	});

	it("restores the default delays, moving the focus to the first one", async () => {
		renderForm("jobs");
		const first = await field(text.delayLabel(1));
		fireEvent.change(first, { target: { value: "90" } });

		fireEvent.click(screen.getByRole("button", { name: text.restoreLabel(text.fields.retryDelaysSeconds.label) }));

		expect(first.value).toBe("1");
		expect(document.activeElement).toBe(first);
	});

	it("names each Keep forever after its value", async () => {
		renderForm("webhooks");
		await field(text.fields.deliveriesKept.label);

		expect(
			screen.getByRole("checkbox", { name: text.keepForeverOf(text.fields.deliveryRetentionDays.label) }),
		).not.toBeNull();
		expect(screen.getByRole("checkbox", { name: text.keepAllOf(text.fields.deliveriesKept.label) })).not.toBeNull();
	});

	it("says why the hub refuses a value, sending only what changed", async () => {
		vi.mocked(api.patch).mockRejectedValue(new ApiError(400, "hub_invalid_request", "too big"));
		renderForm("webhooks");
		fireEvent.change(await field(text.fields.maxWebhooksPerProject.label), { target: { value: "40" } });
		fireEvent.click(save());

		expect(await screen.findByText(messages.errors.hub_invalid_request)).not.toBeNull();
		expect(api.patch).toHaveBeenCalledWith("/settings/delivery", { maxWebhooksPerProject: 40 });
	});
});
