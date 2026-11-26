// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { LinkRequestPage } from "../../src/ui/pages/LinkRequestPage.js";
import { ResetPasswordPage } from "../../src/ui/pages/ResetPasswordPage.js";
import { SignInLinkPage } from "../../src/ui/pages/SignInLinkPage.js";
import { SignInPage } from "../../src/ui/pages/SignInPage.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), setCsrfToken: vi.fn() },
}));

const NEW_PASSWORD = "a brand new battery staple";

let emailLinks = true;
beforeEach(() => {
	emailLinks = true;
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path === "/sign-in/options") return { emailLinks };
		throw new Error(`Unexpected ${path}`);
	});
	vi.mocked(api.post).mockResolvedValue(undefined);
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
			{ path: "/forgot-password", element: <LinkRequestPage kind="passwordReset" /> },
			{ path: "/sign-in/email", element: <LinkRequestPage kind="signInLink" /> },
			{ path: "/reset-password/:token", Component: ResetPasswordPage },
			{ path: "/sign-in/link/:token", Component: SignInLinkPage },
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

const refusal = (code: string, status: number) => new ApiError(status, code, "refused");

describe("the sign-in page", () => {
	it("offers the e-mailed links while e-mail is on", async () => {
		renderAt("/sign-in");

		expect(await screen.findByRole("link", { name: messages.signIn.forgot })).toHaveProperty(
			"href",
			expect.stringMatching(/\/forgot-password$/),
		);
		expect(screen.getByRole("link", { name: messages.signIn.emailLink })).toHaveProperty(
			"href",
			expect.stringMatching(/\/sign-in\/email$/),
		);
	});

	it("hides them while e-mail is off", async () => {
		emailLinks = false;
		renderAt("/sign-in");

		await waitFor(() => expect(api.get).toHaveBeenCalledWith("/sign-in/options"));
		await screen.findByRole("button", { name: messages.signIn.submit });
		expect(screen.queryByRole("link", { name: messages.signIn.forgot })).toBeNull();
		expect(screen.queryByRole("link", { name: messages.signIn.emailLink })).toBeNull();
	});
});

describe("asking for a link", () => {
	it.each([
		["/forgot-password", "/password/forgot", messages.linkRequest.passwordReset.title],
		["/sign-in/email", "/sign-in/link", messages.linkRequest.signInLink.title],
	])("%s posts the address and answers the same neutral line", async (path, endpoint, title) => {
		renderAt(path);
		expect(screen.getByRole("heading", { name: title })).toBeDefined();

		fireEvent.change(screen.getByLabelText(messages.fields.email), { target: { value: "ada@example.com" } });
		fireEvent.click(screen.getByRole("button", { name: messages.linkRequest.submit }));

		expect(await screen.findByText(messages.linkRequest.sent)).toBeDefined();
		expect(api.post).toHaveBeenCalledWith(endpoint, { email: "ada@example.com" });
	});

	it("says when the client asked too often", async () => {
		vi.mocked(api.post).mockRejectedValue(refusal("hub_rate_limited", 429));
		renderAt("/forgot-password");

		fireEvent.change(screen.getByLabelText(messages.fields.email), { target: { value: "ada@example.com" } });
		fireEvent.click(screen.getByRole("button", { name: messages.linkRequest.submit }));

		expect(await screen.findByText(messages.errors.hub_rate_limited)).toBeDefined();
	});
});

describe("the reset page", () => {
	const fill = (password: string, again: string) => {
		fireEvent.change(screen.getByLabelText(messages.resetPassword.newPassword), { target: { value: password } });
		fireEvent.change(screen.getByLabelText(messages.resetPassword.confirm), { target: { value: again } });
		fireEvent.click(screen.getByRole("button", { name: messages.resetPassword.submit }));
	};

	it("asks for the password twice and posts nothing while they differ", async () => {
		renderAt("/reset-password/tok-1");

		fill(NEW_PASSWORD, "something else entirely");

		expect(await screen.findByText(messages.resetPassword.mismatch)).toBeDefined();
		expect(api.post).not.toHaveBeenCalled();
	});

	it("changes the password, then leads to the sign-in page with a success line", async () => {
		const router = renderAt("/reset-password/tok-1");

		fill(NEW_PASSWORD, NEW_PASSWORD);

		expect(await screen.findByText(messages.signIn.passwordReset)).toBeDefined();
		expect(router.state.location.pathname).toBe("/sign-in");
		expect(api.post).toHaveBeenCalledWith("/password/reset", { token: "tok-1", password: NEW_PASSWORD });
	});

	it("says when the link no longer works, with a way to ask again", async () => {
		vi.mocked(api.post).mockRejectedValue(refusal("hub_link_invalid", 400));
		renderAt("/reset-password/tok-1");

		fill(NEW_PASSWORD, NEW_PASSWORD);

		expect(await screen.findByText(messages.errors.hub_link_invalid)).toBeDefined();
		expect(screen.getByRole("link", { name: messages.linkRequest.askAgain })).toHaveProperty(
			"href",
			expect.stringMatching(/\/forgot-password$/),
		);
	});
});

describe("the sign-in link page", () => {
	const replace = vi.fn();
	beforeEach(() => {
		vi.stubGlobal("location", { ...window.location, replace });
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		replace.mockReset();
	});

	it("uses the link only once its button is clicked, then opens the inbox", async () => {
		vi.mocked(api.post).mockResolvedValue({ csrfToken: "t" });
		renderAt("/sign-in/link/tok-2");

		const button = screen.getByRole("button", { name: messages.signInLink.submit });
		expect(api.post).not.toHaveBeenCalled();
		fireEvent.click(button);

		await waitFor(() => expect(replace).toHaveBeenCalledWith("/inbox"));
		expect(api.post).toHaveBeenCalledWith("/sign-in/link/verify", { token: "tok-2" });
	});

	it("says when the link no longer works, with a way to ask again", async () => {
		vi.mocked(api.post).mockRejectedValue(refusal("hub_link_invalid", 400));
		renderAt("/sign-in/link/tok-2");

		fireEvent.click(screen.getByRole("button", { name: messages.signInLink.submit }));

		expect(await screen.findByText(messages.errors.hub_link_invalid)).toBeDefined();
		expect(screen.getByRole("link", { name: messages.linkRequest.askAgain })).toHaveProperty(
			"href",
			expect.stringMatching(/\/sign-in\/email$/),
		);
		expect(replace).not.toHaveBeenCalled();
	});
});
