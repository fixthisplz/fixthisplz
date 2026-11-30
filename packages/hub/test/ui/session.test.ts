import { describe, expect, it, vi } from "vitest";
import { ApiError, CSRF_HEADER, createApiClient } from "../../src/ui/api.js";
import { fetchMe, guardTarget } from "../../src/ui/session.js";

const ME = {
	user: { id: "u1", name: "Ada", email: "ada@example.com", role: "admin" },
	csrfToken: "token-1",
	hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required: false },
	tips: { enabled: false },
};

describe("guardTarget", () => {
	it.each([
		["/inbox", "/setup"],
		["/sign-in", "/setup"],
		["/", "/setup"],
		["/setup", null],
	])("sends %s to %s while the hub needs its first admin", (pathname, target) => {
		expect(guardTarget(pathname, { setupNeeded: true, signedIn: false })).toBe(target);
	});

	it.each([
		["/inbox", "/sign-in"],
		["/profile", "/sign-in"],
		["/", "/sign-in"],
		["/setup", "/sign-in"],
		["/sign-in", null],
	])("sends %s to %s when signed out", (pathname, target) => {
		expect(guardTarget(pathname, { setupNeeded: false, signedIn: false })).toBe(target);
	});

	it.each([
		["/inbox", null],
		["/profile", null],
		["/sign-in", "/"],
		["/setup", "/"],
	])("sends %s to %s when signed in", (pathname, target) => {
		expect(guardTarget(pathname, { setupNeeded: false, signedIn: true })).toBe(target);
	});

	it.each([true, false])("leaves an invitation link open whether signed in or not (%s)", (signedIn) => {
		expect(guardTarget("/invitations/abc", { setupNeeded: false, signedIn })).toBeNull();
	});

	it.each(["/forgot-password", "/sign-in/email"])(
		"lets %s through signed out, and leaves it once signed in",
		(path) => {
			expect(guardTarget(path, { setupNeeded: false, signedIn: false })).toBeNull();
			expect(guardTarget(path, { setupNeeded: false, signedIn: true })).toBe("/");
		},
	);

	it.each(["/reset-password/abc", "/sign-in/link/abc"])("leaves %s open whether signed in or not", (path) => {
		expect(guardTarget(path, { setupNeeded: false, signedIn: false })).toBeNull();
		expect(guardTarget(path, { setupNeeded: false, signedIn: true })).toBeNull();
		expect(guardTarget(path, { setupNeeded: true, signedIn: false })).toBe("/setup");
	});

	it.each([
		[true, false],
		[false, false],
		[false, true],
	])("leaves the API reference open, setup needed %s, signed in %s", (setupNeeded, signedIn) => {
		expect(guardTarget("/api/docs", { setupNeeded, signedIn })).toBeNull();
	});

	it("sends an invitation link to setup while the hub needs its first admin", () => {
		expect(guardTarget("/invitations/abc", { setupNeeded: true, signedIn: false })).toBe("/setup");
	});
});

describe("fetchMe", () => {
	it("answers the signed-in user and makes the next writes carry their CSRF token", async () => {
		const fetchMock = vi.fn(async () => Response.json(ME));
		const client = createApiClient(fetchMock);

		expect(await fetchMe(client)).toEqual(ME);

		await client.post("/sign-out");
		const [, init] = fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit];
		expect(new Headers(init.headers).get(CSRF_HEADER)).toBe("token-1");
	});

	it("answers null when signed out", async () => {
		const client = createApiClient(
			vi.fn(async () => Response.json({ code: "hub_unauthenticated", message: "Sign in first." }, { status: 401 })),
		);

		expect(await fetchMe(client)).toBeNull();
	});

	it("lets other failures through", async () => {
		const client = createApiClient(vi.fn(async () => new Response("down", { status: 503 })));

		await expect(fetchMe(client)).rejects.toBeInstanceOf(ApiError);
	});
});
