// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmailStatus } from "../../src/shared/settings.js";
import { DEFAULT_DELIVERY_SETTINGS } from "../../src/shared/settings-values.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { EmailSettingsForm } from "../../src/ui/pages/settings/EmailSettingsForm.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const text = messages.mailServer;
const SERVER = {
	host: "smtp.example.com",
	port: 587,
	security: "starttls" as const,
	user: "hub",
	from: "Acme bugs <bugs@example.com>",
	hasPassword: true,
};
const STORED: EmailStatus = { enabled: true, source: "settings", server: SERVER };

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderForm(status: EmailStatus) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const page = (current: EmailStatus) => (
		<QueryClientProvider client={client}>
			<EmailSettingsForm status={current} values={DEFAULT_DELIVERY_SETTINGS} />
		</QueryClientProvider>
	);
	const { rerender } = render(page(status));
	return { rerender: (next: EmailStatus) => rerender(page(next)) };
}

const box = (name: string) => screen.getByRole("textbox", { name: new RegExp(`^${name}`) }) as HTMLInputElement;
const number = (name: string) => screen.getByRole("spinbutton", { name: new RegExp(`^${name}`) }) as HTMLInputElement;
const password = () => screen.getByLabelText(new RegExp(`^${text.password}`)) as HTMLInputElement;
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const perMinute = () => number(messages.deliverySettings.fields.emailsPerMinute.label);

describe("EmailSettingsForm", () => {
	it("shows the stored server, never its password, which is kept when only the sender changes", async () => {
		vi.mocked(api.put).mockResolvedValue(STORED);
		renderForm(STORED);
		expect(box(text.host).value).toBe("smtp.example.com");
		expect(password().value).toBe("");
		expect(screen.getByText(text.passwordStored)).not.toBeNull();

		type(box(text.from), "bugs@example.com");
		fireEvent.click(screen.getByRole("button", { name: text.save }));

		await waitFor(() =>
			expect(api.put).toHaveBeenCalledWith("/settings/email", {
				host: "smtp.example.com",
				port: 587,
				security: "starttls",
				user: "hub",
				from: "bugs@example.com",
			}),
		);
		expect(api.patch).not.toHaveBeenCalled();
		expect(await screen.findByText(text.saved)).not.toBeNull();
	});

	// Decision B: one subject, one Save; a change to the server and to a value goes with the same press.
	it("saves the server and the e-mail values with its one Save", async () => {
		vi.mocked(api.put).mockResolvedValue(STORED);
		vi.mocked(api.patch).mockResolvedValue({ ...DEFAULT_DELIVERY_SETTINGS, emailsPerMinute: 12 });
		renderForm(STORED);
		expect(screen.getAllByRole("button", { name: text.save })).toHaveLength(1);

		type(number(text.port), "2525");
		type(password(), "typed-again");
		type(perMinute(), "12");
		fireEvent.click(screen.getByRole("button", { name: text.save }));

		await waitFor(() =>
			expect(api.put).toHaveBeenCalledWith("/settings/email", expect.objectContaining({ port: 2525 })),
		);
		expect(api.patch).toHaveBeenCalledWith("/settings/delivery", { emailsPerMinute: 12 });
		expect(await screen.findByText(text.saved)).not.toBeNull();
	});

	it("sends nothing when nothing changed", async () => {
		renderForm(STORED);
		fireEvent.click(screen.getByRole("button", { name: text.save }));
		await Promise.resolve();
		expect(api.put).not.toHaveBeenCalled();
		expect(api.patch).not.toHaveBeenCalled();
	});

	it("saves a value alone while e-mail is off, the empty server left unsent", async () => {
		vi.mocked(api.patch).mockResolvedValue({ ...DEFAULT_DELIVERY_SETTINGS, emailsPerMinute: 12 });
		renderForm({ enabled: false, source: "none", server: null });
		expect(box(text.host).required).toBe(false);

		type(perMinute(), "12");
		fireEvent.click(screen.getByRole("button", { name: text.save }));

		await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/settings/delivery", { emailsPerMinute: 12 }));
		expect(api.put).not.toHaveBeenCalled();
		type(box(text.host), "smtp.example.com");
		expect(box(text.from).required).toBe(true);
	});

	it("asks for the stored password again once the host, port, security or user changes", () => {
		renderForm(STORED);
		expect(password().required).toBe(false);

		type(box(text.host), "smtp.elsewhere.example");

		expect(password().required).toBe(true);
		expect(screen.getByText(text.passwordAgain)).not.toBeNull();
		type(box(text.host), "smtp.example.com");
		expect(password().required).toBe(false);
	});

	it("sends a new password, or null to remove the stored one", async () => {
		vi.mocked(api.put).mockResolvedValue(STORED);
		renderForm(STORED);
		fireEvent.change(password(), { target: { value: "new-secret" } });
		fireEvent.click(screen.getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.put).toHaveBeenLastCalledWith("/settings/email", expect.objectContaining({ password: "new-secret" })),
		);

		fireEvent.click(screen.getByRole("checkbox", { name: text.removePassword }));
		fireEvent.click(screen.getByRole("button", { name: text.save }));
		await waitFor(() =>
			expect(api.put).toHaveBeenLastCalledWith("/settings/email", expect.objectContaining({ password: null })),
		);
	});

	it("warns that nothing is encrypted with security None", () => {
		renderForm({ enabled: false, source: "none", server: null });
		expect(screen.queryByText(text.noneWarning)).toBeNull();
		fireEvent.click(screen.getByRole("combobox", { name: text.security }));
		fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: text.securities.none }));
		expect(screen.getByText(text.noneWarning)).not.toBeNull();
	});

	it("is read-only with a note when SMTP_URL sets the server, its values still saved", async () => {
		vi.mocked(api.patch).mockResolvedValue({ ...DEFAULT_DELIVERY_SETTINGS, emailsPerMinute: 12 });
		renderForm({ enabled: true, source: "environment", server: { ...SERVER, user: null } });
		expect(screen.getByText(text.fromEnvironment)).not.toBeNull();
		expect(box(text.host).readOnly).toBe(true);
		expect(screen.queryByLabelText(new RegExp(`^${text.password}`))).toBeNull();
		expect(screen.getByRole("button", { name: text.test })).not.toBeNull();

		type(perMinute(), "12");
		fireEvent.click(screen.getByRole("button", { name: text.save }));

		await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/settings/delivery", { emailsPerMinute: 12 }));
		expect(api.put).not.toHaveBeenCalled();
	});

	it("says off without a server, offering no test or Turn off", () => {
		renderForm({ enabled: false, source: "none", server: null });
		expect(screen.getByText(text.off)).not.toBeNull();
		expect(screen.queryByRole("button", { name: text.test })).toBeNull();
		expect(screen.queryByRole("button", { name: text.turnOff })).toBeNull();
	});

	it("turns e-mail off once confirmed, the empty form back to its defaults", async () => {
		vi.mocked(api.delete).mockResolvedValue(undefined);
		const none = { ...STORED, server: { ...SERVER, security: "none" as const } };
		const form = renderForm(none);
		expect(screen.getByText(text.noneWarning)).not.toBeNull();
		fireEvent.click(screen.getByRole("button", { name: text.turnOff }));
		const dialog = await screen.findByRole("dialog", { name: text.turnOffTitle });
		fireEvent.click(within(dialog).getByRole("button", { name: text.turnOffSubmit }));
		await waitFor(() => expect(api.delete).toHaveBeenCalledWith("/settings/email"));

		form.rerender({ enabled: false, source: "none", server: null });

		expect(box(text.host).value).toBe("");
		expect(number(text.port).value).toBe("587");
		expect(screen.getByRole("combobox", { name: text.security }).textContent).toContain(text.securities.starttls);
		expect(screen.queryByText(text.noneWarning)).toBeNull();
	});

	it("sends a test and shows its result in place", async () => {
		vi.mocked(api.post).mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, error: "SMTP 535" });
		renderForm(STORED);
		fireEvent.click(screen.getByRole("button", { name: text.test }));
		expect(await screen.findByText(text.testSent)).not.toBeNull();
		expect(api.post).toHaveBeenCalledWith("/settings/email/test");
		fireEvent.click(screen.getByRole("button", { name: text.test }));
		expect(await screen.findByText(text.testFailed("SMTP 535"))).not.toBeNull();
	});

	it("says why the hub refuses the server", async () => {
		vi.mocked(api.put).mockRejectedValue(new ApiError(409, "hub_email_from_environment", "No"));
		renderForm(STORED);
		type(box(text.from), "bugs@example.com");
		fireEvent.click(screen.getByRole("button", { name: text.save }));
		expect(await screen.findByText(messages.errors.hub_email_from_environment)).not.toBeNull();
	});
});
