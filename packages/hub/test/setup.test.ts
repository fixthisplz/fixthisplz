import { describe, expect, it } from "vitest";
import { createSetupCode, needsSetup, startSetup } from "../src/server/auth/setup.js";
import { user } from "../src/server/db/schema/index.js";
import type { LogEntry } from "../src/server/log.js";
import { readGeneralSettings } from "../src/server/settings.js";
import { ADMIN, call, SETUP_CODE, signedIn, testApp, testDatabase } from "./helpers.js";

const setupBody = { code: SETUP_CODE, ...ADMIN };

describe("startSetup", () => {
	it("prints a new setup code once when no user exists", () => {
		const { db } = testDatabase();
		const logs: LogEntry[] = [];

		const code = startSetup(db, (entry) => logs.push(entry));

		expect(code).toMatch(/^[\w-]{20,}$/);
		expect(logs).toHaveLength(1);
		expect(JSON.stringify(logs[0])).toContain(code);
	});

	it("prints nothing once a user exists", async () => {
		const { app, db } = testApp();
		await signedIn(app);
		const logs: LogEntry[] = [];

		expect(startSetup(db, (entry) => logs.push(entry))).toBeUndefined();
		expect(logs).toEqual([]);
	});

	it("draws a different code each time", () => {
		expect(createSetupCode()).not.toBe(createSetupCode());
	});
});

describe("GET /api/v1/setup", () => {
	it("says setup is needed while no user exists", async () => {
		const { app } = testApp();

		const response = await call(app, "GET", "/api/v1/setup");

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ needed: true });
	});

	it("says setup is done once the first admin exists", async () => {
		const { app } = testApp();
		await signedIn(app);

		expect(await (await call(app, "GET", "/api/v1/setup")).json()).toEqual({ needed: false });
	});
});

describe("POST /api/v1/setup", () => {
	it("creates the first admin and signs them in", async () => {
		const { app, db } = testApp();

		const response = await call(app, "POST", "/api/v1/setup", { body: setupBody });

		expect(response.status).toBe(201);
		const body = await response.json();
		expect(body).toEqual({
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
		expect(response.headers.getSetCookie().join("\n")).toMatch(/session_token=/);
		expect(db.select().from(user).all()).toEqual([expect.objectContaining({ email: ADMIN.email, role: "admin" })]);
		expect(needsSetup(db)).toBe(false);
	});

	it("makes the language of the setup page the hub's default", async () => {
		const { app, db } = testApp();

		await call(app, "POST", "/api/v1/setup", { body: { ...setupBody, language: "fr" } });

		expect(readGeneralSettings(db).defaultLanguage).toBe("fr");
	});

	it("refuses a language the hub does not speak", async () => {
		const { app } = testApp();

		const response = await call(app, "POST", "/api/v1/setup", { body: { ...setupBody, language: "de" } });

		expect(response.status).toBe(400);
	});

	it("keeps the password hashed, never in clear", async () => {
		const { app, db } = testApp();
		await call(app, "POST", "/api/v1/setup", { body: setupBody });

		const stored = db.$client.prepare("SELECT password FROM account").pluck().get() as string;
		expect(stored).not.toContain(ADMIN.password);
		expect(stored).toMatch(/^[0-9a-f]+:[0-9a-f]+$/);
	});

	it("stores the e-mail in lower case", async () => {
		const { app } = testApp();

		const response = await call(app, "POST", "/api/v1/setup", { body: { ...setupBody, email: "Ada@Example.COM" } });

		expect((await response.json()).user.email).toBe("ada@example.com");
	});

	it("refuses a wrong setup code and creates nobody", async () => {
		const { app, db } = testApp();

		const response = await call(app, "POST", "/api/v1/setup", { body: { ...setupBody, code: "wrong-code" } });

		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ code: "hub_setup_code_invalid" });
		expect(needsSetup(db)).toBe(true);
	});

	it("is closed for good once a user exists, even with the right code", async () => {
		const { app, db } = testApp();
		await signedIn(app);

		const response = await call(app, "POST", "/api/v1/setup", {
			body: { ...setupBody, email: "mallory@example.com" },
		});

		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ code: "hub_setup_closed" });
		expect(db.select().from(user).all()).toHaveLength(1);
	});

	it.each([
		["a password shorter than 12 characters", { password: "short-pass1" }],
		["an invalid e-mail", { email: "not-an-email" }],
		["an empty name", { name: "  " }],
	])("refuses %s", async (_case, change) => {
		const { app, db } = testApp();

		const response = await call(app, "POST", "/api/v1/setup", { body: { ...setupBody, ...change } });

		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ code: "hub_invalid_request" });
		expect(needsSetup(db)).toBe(true);
	});

	it("creates only one admin when two setups race", async () => {
		const { app, db } = testApp();

		const responses = await Promise.all([
			call(app, "POST", "/api/v1/setup", { body: setupBody }),
			call(app, "POST", "/api/v1/setup", { body: { ...setupBody, email: "eve@example.com" } }),
		]);

		expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
		expect(db.select().from(user).all()).toHaveLength(1);
	});
});
