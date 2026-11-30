import { describe, expect, it } from "vitest";
import { listAudit } from "../src/server/audit.js";
import { userIdByEmail } from "../src/server/auth/accounts.js";
import { ADMIN, call, signedIn, signInAgain, testApp } from "./helpers.js";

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
			user: {
				id: expect.any(String),
				name: ADMIN.name,
				email: ADMIN.email,
				role: "admin",
				language: "en",
				languageChoice: null,
			},
			csrfToken: expect.any(String),
			hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
			twoFactor: { enabled: false, required: false },
			tips: { enabled: true },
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

		expect(Object.keys(body).sort()).toEqual(["csrfToken", "hub", "tips", "twoFactor", "user"]);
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

	it("logs every failure as JSON without the password, the typed e-mail or the address", async () => {
		const { app, db, logs } = testApp();
		await signedIn(app);
		for (let i = 0; i < 6; i++) await signIn(app, "hunter2-not-the-password");
		await call(app, "POST", "/api/v1/sign-in", {
			body: { email: "nobody-here@example.com", password: "x" },
			address: "198.51.100.7",
		});

		const failures = logs.filter((entry) => entry.message === "sign-in failed");
		expect(failures).toHaveLength(7);
		const adminId = userIdByEmail(db, ADMIN.email);
		expect(failures[0]).toEqual({
			level: "warn",
			message: "sign-in failed",
			reason: "invalid_credentials",
			userId: adminId,
		});
		expect(failures[5]).toMatchObject({ reason: "locked", userId: adminId });
		expect(failures[6]).toEqual({ level: "warn", message: "sign-in failed", reason: "invalid_credentials" });
		const written = JSON.stringify(logs);
		expect(written).not.toContain("hunter2");
		expect(written).not.toContain("203.0.113.1");
		expect(written).not.toContain(ADMIN.email);
		expect(written).not.toContain("nobody-here");
	});

	it("audits a sign-in, a failure and a lock against an existing account, never an unknown address", async () => {
		const { app, db } = testApp();
		await signedIn(app);
		db.$client.exec("DELETE FROM audit_log");
		await signInAgain(app);
		for (let i = 0; i < 9; i++) await signIn(app, "hunter2-not-the-password");
		await call(app, "POST", "/api/v1/sign-in", { body: { email: "nobody-here@example.com", password: "x" } });

		const entries = listAudit(db, { group: "sign_in" }).entries;
		expect(entries.map((entry) => entry.action).toReversed()).toEqual([
			"sign_in",
			...Array.from({ length: 5 }, () => "sign_in_failed"),
			"locked",
		]);
		expect(entries.every((entry) => entry.actor?.name === ADMIN.name)).toBe(true);
		expect(JSON.stringify(entries)).not.toContain("hunter2");
		expect(JSON.stringify(entries)).not.toContain("@");
	});

	it("audits no lock against an account that is not locked itself", async () => {
		const { app, db } = testApp();
		await signedIn(app);
		for (let i = 0; i < 5; i++) await signIn(app, "x", "198.51.100.9", `user${i}@example.com`);
		db.$client.exec("DELETE FROM audit_log");

		const refused = await signIn(app, "hunter2-not-the-password", "198.51.100.9");

		expect(refused.status).toBe(429);
		expect(listAudit(db, { group: "sign_in" }).entries).toEqual([]);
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
