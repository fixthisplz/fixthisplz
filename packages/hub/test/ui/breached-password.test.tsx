// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { InvitationPage } from "../../src/ui/pages/InvitationPage.js";
import { ProfilePage } from "../../src/ui/pages/ProfilePage.js";
import { ResetPasswordPage } from "../../src/ui/pages/ResetPasswordPage.js";
import { SetupPage } from "../../src/ui/pages/SetupPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), setCsrfToken: vi.fn() },
}));

const PASSWORD = "password1234 is common";

beforeEach(() => {
	vi.mocked(api.get).mockImplementation(async (path: string) => {
		if (path.startsWith("/invitations/accept/")) return { email: "nora@example.com", role: "member", invitedBy: "Ada" };
		return new Promise(() => {});
	});
	vi.mocked(api.post).mockRejectedValue(new ApiError(400, "hub_password_breached", "server text"));
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderAt(path: string) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, {
		user: { id: "u1", name: "Ada", email: "ada@example.com", role: "admin", language: "en", languageChoice: null },
		csrfToken: "t",
		hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
		twoFactor: { enabled: false, required: false },
		tips: { enabled: false },
	});
	const router = createMemoryRouter(
		[
			{ path: "/setup", Component: SetupPage },
			{ path: "/invitations/:token", Component: InvitationPage },
			{ path: "/profile/:topic?", Component: ProfilePage },
			{ path: "/reset-password/:token", Component: ResetPasswordPage },
		],
		{ initialEntries: [path] },
	);
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}

// A field by its label, which may be followed by the field's hint.
const type = async (label: string, value: string) =>
	fireEvent.change(await screen.findByLabelText(new RegExp(`^${label}($|[^a-z ])`)), { target: { value } });

// Each screen where a password is chosen: its path, how to fill it, its button.
const screens = {
	setup: {
		path: "/setup",
		fill: async () => {
			await type(messages.setup.code, "code");
			await type(messages.fields.name, "Ada");
			await type(messages.fields.email, "ada@example.com");
			await type(messages.fields.password, PASSWORD);
		},
		submit: messages.setup.submit,
	},
	invitation: {
		path: "/invitations/tok-1",
		fill: async () => {
			await type(messages.fields.name, "Nora");
			await type(messages.fields.password, PASSWORD);
		},
		submit: messages.invitation.submit,
	},
	profile: {
		path: "/profile/password",
		fill: async () => {
			await type(messages.profile.currentPassword, "the current one");
			await type(messages.profile.newPassword, PASSWORD);
		},
		submit: messages.profile.changePassword,
	},
	reset: {
		path: "/reset-password/tok-1",
		fill: async () => {
			await type(messages.resetPassword.newPassword, PASSWORD);
			await type(messages.resetPassword.confirm, PASSWORD);
		},
		submit: messages.resetPassword.submit,
	},
};

describe.each(Object.entries(screens))("the %s screen", (_name, { path, fill, submit }) => {
	it("says the password appeared in a known data breach", async () => {
		renderAt(path);
		await fill();

		fireEvent.click(screen.getByRole("button", { name: submit }));

		expect(await screen.findByText(messages.errors.hub_password_breached)).toBeDefined();
	});
});

describe("the setup screen", () => {
	it("sends the language it is shown in, which becomes the hub's default", async () => {
		renderAt("/setup");
		await screens.setup.fill();

		fireEvent.click(screen.getByRole("button", { name: screens.setup.submit }));

		await screen.findByText(messages.errors.hub_password_breached);
		expect(api.post).toHaveBeenCalledWith("/setup", expect.objectContaining({ language: messages.locale }));
	});
});
