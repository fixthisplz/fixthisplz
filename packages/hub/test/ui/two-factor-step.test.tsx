// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { SignInLinkPage } from "../../src/ui/pages/SignInLinkPage.js";
import { SignInPage } from "../../src/ui/pages/SignInPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), setCsrfToken: vi.fn() },
}));

const text = messages.twoFactorStep;
const ME: Me = {
	user: { id: "u1", name: "Ada", email: "ada@example.com", role: "admin", language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: true, required: false },
	tips: { enabled: true },
};

beforeEach(() => {
	vi.mocked(api.get).mockResolvedValue({ emailLinks: false });
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderAt(path: string) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const router = createMemoryRouter(
		[
			{ path: "/sign-in", Component: SignInPage },
			{ path: "/sign-in/link/:token", Component: SignInLinkPage },
		],
		{ initialEntries: [path] },
	);
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return client;
}

describe("signing in with two-factor", () => {
	it("moves to the code step after the password, then signs in with the code", async () => {
		vi.mocked(api.post).mockImplementation(async (path: string) => (path === "/sign-in" ? { twoFactor: true } : ME));
		const client = renderAt("/sign-in");
		fireEvent.change(screen.getByLabelText(messages.fields.email), { target: { value: "ada@example.com" } });
		fireEvent.change(screen.getByLabelText(messages.fields.password), { target: { value: "pw" } });
		fireEvent.click(screen.getByRole("button", { name: messages.signIn.submit }));

		const code = await screen.findByLabelText(text.code);
		expect(code.getAttribute("autocomplete")).toBe("one-time-code");
		expect(code.getAttribute("inputmode")).toBe("numeric");
		expect(document.activeElement).toBe(code);
		fireEvent.change(code, { target: { value: "123 456" } });
		fireEvent.click(screen.getByRole("button", { name: text.submit }));

		await waitFor(() => expect(client.getQueryData(queryKeys.me)).toEqual(ME));
		expect(api.post).toHaveBeenLastCalledWith("/sign-in/two-factor", { code: "123456" });
	});

	it("takes a recovery code instead, and says why a code was refused", async () => {
		vi.mocked(api.post).mockImplementation(async (path: string) => {
			if (path === "/sign-in") return { twoFactor: true };
			throw new ApiError(401, "hub_two_factor_invalid", "refused");
		});
		renderAt("/sign-in");
		fireEvent.change(screen.getByLabelText(messages.fields.email), { target: { value: "ada@example.com" } });
		fireEvent.change(screen.getByLabelText(messages.fields.password), { target: { value: "pw" } });
		fireEvent.click(screen.getByRole("button", { name: messages.signIn.submit }));
		fireEvent.click(await screen.findByRole("button", { name: text.useRecovery }));
		fireEvent.change(screen.getByLabelText(text.recoveryCode), { target: { value: "abcde-12345" } });
		fireEvent.click(screen.getByRole("button", { name: text.submit }));

		expect(await screen.findByText(messages.errors.hub_two_factor_invalid)).not.toBeNull();
		expect(api.post).toHaveBeenLastCalledWith("/sign-in/two-factor", { recoveryCode: "abcde-12345" });
		fireEvent.click(screen.getByRole("button", { name: text.restart }));
		expect(await screen.findByLabelText(messages.fields.password)).not.toBeNull();
	});

	it("says how long the code step is paused, from the hub's Retry-After", async () => {
		vi.mocked(api.post).mockImplementation(async (path: string) => {
			if (path === "/sign-in") return { twoFactor: true };
			throw new ApiError(429, "hub_sign_in_locked", "locked", 3540);
		});
		renderAt("/sign-in");
		fireEvent.change(screen.getByLabelText(messages.fields.email), { target: { value: "ada@example.com" } });
		fireEvent.change(screen.getByLabelText(messages.fields.password), { target: { value: "pw" } });
		fireEvent.click(screen.getByRole("button", { name: messages.signIn.submit }));
		fireEvent.change(await screen.findByLabelText(text.code), { target: { value: "000000" } });
		fireEvent.click(screen.getByRole("button", { name: text.submit }));

		expect(await screen.findByText(text.locked(59))).not.toBeNull();
	});

	it("after a recovery code, says how many are left before going on", async () => {
		vi.mocked(api.post).mockImplementation(async (path: string) =>
			path === "/sign-in" ? { twoFactor: true } : { ...ME, recoveryCodesLeft: 0 },
		);
		const client = renderAt("/sign-in");
		fireEvent.change(screen.getByLabelText(messages.fields.email), { target: { value: "ada@example.com" } });
		fireEvent.change(screen.getByLabelText(messages.fields.password), { target: { value: "pw" } });
		fireEvent.click(screen.getByRole("button", { name: messages.signIn.submit }));
		fireEvent.click(await screen.findByRole("button", { name: text.useRecovery }));
		fireEvent.change(screen.getByLabelText(text.recoveryCode), { target: { value: "abcde-23456" } });
		fireEvent.click(screen.getByRole("button", { name: text.submit }));

		expect(await screen.findByText(text.codesLeft(0))).not.toBeNull();
		const go = screen.getByRole("button", { name: text.continue });
		expect(document.activeElement).toBe(go);
		expect(client.getQueryData(queryKeys.me)).toBeUndefined();
		fireEvent.click(go);
		await waitFor(() => expect(client.getQueryData(queryKeys.me)).toMatchObject({ user: ME.user }));
	});

	it("signs an account without two-factor straight in: its answer's twoFactor field is its status", async () => {
		const without: Me = { ...ME, twoFactor: { enabled: false, required: false } };
		vi.mocked(api.post).mockResolvedValue(without);
		const client = renderAt("/sign-in");
		fireEvent.change(screen.getByLabelText(messages.fields.email), { target: { value: "ada@example.com" } });
		fireEvent.change(screen.getByLabelText(messages.fields.password), { target: { value: "pw" } });
		fireEvent.click(screen.getByRole("button", { name: messages.signIn.submit }));

		await waitFor(() => expect(client.getQueryData(queryKeys.me)).toEqual(without));
		expect(screen.queryByLabelText(text.code)).toBeNull();
	});

	it("signs an account without two-factor straight in after a sign-in link", async () => {
		vi.mocked(api.post).mockResolvedValue({ ...ME, twoFactor: { enabled: false, required: false } });
		renderAt("/sign-in/link/tok");
		fireEvent.click(await screen.findByRole("button", { name: messages.signInLink.submit }));

		await waitFor(() => expect(api.post).toHaveBeenCalled());
		expect(screen.queryByLabelText(text.code)).toBeNull();
	});

	it("asks the code after a sign-in link too", async () => {
		vi.mocked(api.post).mockResolvedValue({ twoFactor: true });
		renderAt("/sign-in/link/tok");
		fireEvent.click(await screen.findByRole("button", { name: messages.signInLink.submit }));

		expect(await screen.findByLabelText(text.code)).not.toBeNull();
	});
});
