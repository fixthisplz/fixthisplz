// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../../src/shared/account.js";
import { ApiError, api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { ProfilePage } from "../../src/ui/pages/ProfilePage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), setCsrfToken: vi.fn() },
}));

const text = messages.twoFactor;
const URI = "otpauth://totp/FixThisPlz:ada%40example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=FixThisPlz";
const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const CODES = ["abcde-12345", "fghij-67890"];

const me = (twoFactor: Me["twoFactor"], role: "admin" | "member" = "member"): Me => ({
	user: { id: "u1", name: "Ada", email: "ada@example.com", role, language: "en", languageChoice: null },
	csrfToken: "t",
	hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	twoFactor,
	tips: { enabled: false },
});
let state: { enabled: boolean; required: boolean; recoveryCodesLeft: number | null };

beforeEach(() => {
	state = { enabled: false, required: false, recoveryCodesLeft: null };
	vi.mocked(api.get).mockImplementation(async (path: string) =>
		path === "/me/two-factor" ? state : new Promise(() => {}),
	);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderTopic(signedIn = me({ enabled: false, required: false })) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(queryKeys.me, signedIn);
	const router = createMemoryRouter([{ path: "/profile/:topic?", Component: ProfilePage }], {
		initialEntries: ["/profile/two-factor"],
	});
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return client;
}

describe("Profile → Two-factor, off", () => {
	it("asks the password, shows the QR code and the key in groups of four, then a code, then the recovery codes", async () => {
		vi.mocked(api.post).mockImplementation(async (path: string) => {
			if (path === "/me/two-factor/setup") return { totpUri: URI, secret: SECRET };
			return { me: me({ enabled: true, required: false }), recoveryCodes: CODES };
		});
		const client = renderTopic();

		expect(await screen.findByText(text.offIntro)).not.toBeNull();
		fireEvent.click(screen.getByRole("button", { name: text.turnOn }));
		const password = screen.getByLabelText(new RegExp(`^${text.password}`));
		expect(document.activeElement).toBe(password);
		fireEvent.change(password, { target: { value: "correct horse battery" } });
		fireEvent.click(screen.getByRole("button", { name: text.next }));

		expect(await screen.findByRole("img", { name: text.qrLabel })).not.toBeNull();
		expect(document.activeElement).toBe(screen.getByRole("heading", { name: text.scanTitle }));
		expect(screen.getByText("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP")).not.toBeNull();
		expect(screen.getByRole("link", { name: text.openApp }).getAttribute("href")).toBe(URI);
		const code = screen.getByLabelText(new RegExp(`^${text.code}`));
		expect(code.getAttribute("autocomplete")).toBe("one-time-code");
		expect(code.getAttribute("inputmode")).toBe("numeric");
		fireEvent.change(code, { target: { value: "123456" } });
		fireEvent.click(screen.getByRole("button", { name: text.confirm }));

		const list = await screen.findByRole("list", { name: text.codesLabel });
		expect(document.activeElement).toBe(screen.getByRole("heading", { name: text.codesTitle }));
		expect(
			within(list)
				.getAllByRole("listitem")
				.map((item) => item.textContent),
		).toEqual(CODES);
		expect(api.post).toHaveBeenCalledWith("/me/two-factor/setup", { password: "correct horse battery" });
		expect(api.post).toHaveBeenCalledWith("/me/two-factor/confirm", { code: "123456" });
		expect(client.getQueryData<Me>(queryKeys.me)?.twoFactor.enabled).toBe(false);
		expect(screen.getByRole("button", { name: text.copyCodes })).not.toBeNull();
		expect(screen.getByRole("button", { name: text.download })).not.toBeNull();

		state = { enabled: true, required: false, recoveryCodesLeft: 2 };
		fireEvent.click(screen.getByRole("button", { name: text.saved }));
		expect(await screen.findByText(text.codesLeft(2))).not.toBeNull();
		expect(document.activeElement).toBe(screen.getByText(text.codesLeft(2)));
		expect(client.getQueryData<Me>(queryKeys.me)?.twoFactor.enabled).toBe(true);
	});
});

describe("Profile → Two-factor, a wrong code while turning it on", () => {
	it("asks to type the code again, never about a sign-in", async () => {
		vi.mocked(api.post).mockImplementation(async (path: string) => {
			if (path === "/me/two-factor/setup") return { totpUri: URI, secret: SECRET };
			throw new ApiError(400, "hub_two_factor_invalid", "wrong");
		});
		renderTopic();
		fireEvent.click(await screen.findByRole("button", { name: text.turnOn }));
		fireEvent.change(screen.getByLabelText(new RegExp(`^${text.password}`)), { target: { value: "pw" } });
		fireEvent.click(screen.getByRole("button", { name: text.next }));
		fireEvent.change(await screen.findByLabelText(new RegExp(`^${text.code}`)), { target: { value: "000000" } });
		fireEvent.click(screen.getByRole("button", { name: text.confirm }));

		expect(await screen.findByText(text.wrongCode)).not.toBeNull();
	});
});

describe("Profile → Two-factor, on", () => {
	it("tells the codes left, makes new ones with the password, and turns off with the password", async () => {
		state = { enabled: true, required: false, recoveryCodesLeft: 7 };
		vi.mocked(api.post).mockImplementation(async (path: string) =>
			path === "/me/two-factor/recovery-codes" ? { recoveryCodes: CODES } : me({ enabled: false, required: false }),
		);
		const client = renderTopic(me({ enabled: true, required: false }));

		expect(await screen.findByText(text.codesLeft(7))).not.toBeNull();
		expect(document.activeElement).toBe(document.body);
		const fresh = screen.getByRole("region", { name: text.newCodes });
		fireEvent.change(within(fresh).getByLabelText(new RegExp(`^${text.password}`)), { target: { value: "pw" } });
		fireEvent.click(within(fresh).getByRole("button", { name: text.newCodesSubmit }));
		expect(await screen.findByRole("list", { name: text.codesLabel })).not.toBeNull();
		expect(document.activeElement).toBe(screen.getByRole("heading", { name: text.codesTitle }));
		fireEvent.click(screen.getByRole("button", { name: text.saved }));
		expect(document.activeElement).toBe(screen.getByText(text.codesLeft(7)));

		const off = await screen.findByRole("region", { name: text.turnOff });
		fireEvent.change(within(off).getByLabelText(new RegExp(`^${text.password}`)), { target: { value: "pw" } });
		fireEvent.click(within(off).getByRole("button", { name: text.turnOffSubmit }));

		await waitFor(() => expect(client.getQueryData<Me>(queryKeys.me)?.twoFactor.enabled).toBe(false));
		expect(api.post).toHaveBeenCalledWith("/me/two-factor/disable", { password: "pw" });
	});

	it("cannot be turned off by an admin while the hub requires it", async () => {
		state = { enabled: true, required: false, recoveryCodesLeft: 7 };
		vi.mocked(api.get).mockImplementation(async (path: string) => {
			if (path === "/me/two-factor") return state;
			if (path === "/settings/security") return { requireTwoFactorForAdmins: true };
			return new Promise(() => {});
		});
		renderTopic(me({ enabled: true, required: false }, "admin"));

		expect(await screen.findByText(text.requiredNote)).not.toBeNull();
		expect(screen.queryByRole("button", { name: text.turnOffSubmit })).toBeNull();
	});
});
