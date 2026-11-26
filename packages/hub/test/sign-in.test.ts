import { describe, expect, it } from "vitest";
import { ADMIN, call, signedIn, testApp } from "./helpers.js";

const signIn = (
	app: ReturnType<typeof testApp>["app"],
	password: string,
	address = "203.0.113.1",
	email = ADMIN.email,
) => call(app, "POST", "/api/v1/sign-in", { body: { email, password }, address });

describe("POST /api/v1/sign-in", () => {
	it("signs in with the right password and answers the profile and a CSRF token", async () => {
		const { app } = testApp();
		await signedIn(app);

		const response = await signIn(app, ADMIN.password);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			user: { id: expect.any(String), name: ADMIN.name, email: ADMIN.email, role: "admin" },
			csrfToken: expect.any(String),
			hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
		});
	});

	it("sets an HttpOnly, Secure, SameSite=Lax session cookie for 7 days", async () => {
		const { app } = testApp();
		await signedIn(app);

		const response = await signIn(app, ADMIN.password);

		const cookie = response.headers.getSetCookie().find((line) => line.includes("session_token="));
		expect(cookie).toMatch(/HttpOnly/i);
		expect(cookie).toMatch(/Secure/i);
		expect(cookie).toMatch(/SameSite=Lax/i);
		expect(cookie).toMatch(/Max-Age=604800/i);
	});

	it("never answers the session token in the body", async () => {
		const { app } = testApp();
		await signedIn(app);

		const body = await (await signIn(app, ADMIN.password)).json();

		expect(Object.keys(body).sort()).toEqual(["csrfToken", "hub", "user"]);
	});

	it("refuses a wrong password with the same answer as an unknown e-mail", async () => {
		const { app } = testApp();
		await signedIn(app);

		const wrongPassword = await signIn(app, "not the password");
		const unknownEmail = await signIn(app, ADMIN.password, "203.0.113.1", "nobody@example.com");

		expect(wrongPassword.status).toBe(401);
		expect(await wrongPassword.json()).toMatchObject({ code: "hub_sign_in_failed" });
		expect(unknownEmail.status).toBe(401);
		expect(await unknownEmail.json()).toMatchObject({ code: "hub_sign_in_failed" });
	});

	it("locks an account after 5 failures within 15 minutes, from any address", async () => {
		const { app } = testApp();
		await signedIn(app);
		for (let i = 0; i < 5; i++) await signIn(app, "not the password", `203.0.113.${i + 10}`);

		const response = await signIn(app, ADMIN.password, "198.51.100.9");

		expect(response.status).toBe(429);
		expect(await response.json()).toMatchObject({ code: "hub_sign_in_locked" });
		expect(response.headers.getSetCookie()).toEqual([]);
	});

	it("locks an address after 5 failures within 15 minutes, for any account", async () => {
		const { app } = testApp();
		await signedIn(app);
		for (let i = 0; i < 5; i++) await signIn(app, "whatever-password", "203.0.113.7", `user${i}@example.com`);

		const fromLockedAddress = await signIn(app, ADMIN.password, "203.0.113.7");
		const fromOtherAddress = await signIn(app, ADMIN.password, "198.51.100.9");

		expect(fromLockedAddress.status).toBe(429);
		expect(fromOtherAddress.status).toBe(200);
	});

	it("checks at most 5 passwords of a burst of simultaneous sign-ins", async () => {
		const { app } = testApp();
		await signedIn(app);

		const responses = await Promise.all(Array.from({ length: 8 }, () => signIn(app, "not the password")));

		const codes = await Promise.all(responses.map(async (response) => (await response.json()).code));
		expect(codes.filter((code) => code === "hub_sign_in_failed")).toHaveLength(5);
		expect(codes.filter((code) => code === "hub_sign_in_locked")).toHaveLength(3);
		expect((await signIn(app, ADMIN.password, "198.51.100.9")).status).toBe(429);
	});

	it("checks at most 5 passwords of a burst from one address, whatever the accounts", async () => {
		const { app } = testApp();
		await signedIn(app);

		const responses = await Promise.all(
			Array.from({ length: 8 }, (_, i) => signIn(app, "not the password", "203.0.113.7", `user${i}@example.com`)),
		);

		expect(responses.filter((response) => response.status === 401)).toHaveLength(5);
		expect(responses.filter((response) => response.status === 429)).toHaveLength(3);
	});

	it("logs every failure as JSON without the password or the address", async () => {
		const { app, logs } = testApp();
		await signedIn(app);
		for (let i = 0; i < 6; i++) await signIn(app, "hunter2-not-the-password");

		const failures = logs.filter((entry) => entry.message === "sign-in failed");
		expect(failures).toHaveLength(6);
		expect(failures[0]).toMatchObject({ level: "warn", email: ADMIN.email, reason: "invalid_credentials" });
		expect(failures[5]).toMatchObject({ reason: "locked" });
		const written = JSON.stringify(logs);
		expect(written).not.toContain("hunter2");
		expect(written).not.toContain("203.0.113.1");
	});

	it("refuses a sign-in posted from another origin", async () => {
		const { app } = testApp();
		await signedIn(app);

		const response = await call(app, "POST", "/api/v1/sign-in", {
			body: { email: ADMIN.email, password: ADMIN.password },
			origin: "https://evil.example.net",
		});

		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ code: "hub_origin_refused" });
	});
});

describe("POST /api/v1/sign-out", () => {
	it("ends the session", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "POST", "/api/v1/sign-out", { session });

		expect(response.status).toBe(204);
		expect((await call(app, "GET", "/api/v1/me", { session })).status).toBe(401);
	});

	it("needs a session", async () => {
		const { app } = testApp();

		expect((await call(app, "POST", "/api/v1/sign-out")).status).toBe(401);
	});
});
