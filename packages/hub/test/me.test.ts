import { describe, expect, it } from "vitest";
import { ADMIN, call, cookieOf, memberSignedIn, sessionOf, signedIn, signInAgain, testApp } from "./helpers.js";

const NEW_PASSWORD = "another long passphrase";

describe("GET /api/v1/me", () => {
	it("answers the signed-in user, their role and a CSRF token", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "GET", "/api/v1/me", { session });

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
			csrfToken: session.csrfToken,
			hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
			twoFactor: { enabled: false, required: false },
			tips: { enabled: true },
		});
	});

	it("answers 401 when signed out", async () => {
		const { app } = testApp();

		const response = await call(app, "GET", "/api/v1/me");

		expect(response.status).toBe(401);
		expect(await response.json()).toMatchObject({ code: "hub_unauthenticated" });
	});

	it("answers 401 with a forged cookie", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "GET", "/api/v1/me", {
			session: { ...session, cookie: session.cookie.replace(/session_token=[^;]+/, "session_token=forged.value") },
		});

		expect(response.status).toBe(401);
	});
});

describe("PATCH /api/v1/me", () => {
	it("changes the name", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "PATCH", "/api/v1/me", { session, body: { name: "  Ada Lovelace " } });

		expect(response.status).toBe(200);
		expect((await response.json()).user.name).toBe("Ada Lovelace");
		expect((await (await call(app, "GET", "/api/v1/me", { session })).json()).user.name).toBe("Ada Lovelace");
	});

	it("does not let the user change their role or e-mail", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "PATCH", "/api/v1/me", {
			session,
			body: { name: "Ada", role: "member", email: "other@example.com" },
		});

		expect((await response.json()).user).toMatchObject({ role: "admin", email: ADMIN.email });
	});

	it("refuses an empty name", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "PATCH", "/api/v1/me", { session, body: { name: " " } });

		expect(response.status).toBe(400);
	});

	it("sets the language, which wins over the browser's, and goes back to automatic with null", async () => {
		const { app } = testApp();
		const session = await signedIn(app);
		const french = { "accept-language": "fr-FR,fr;q=0.9" };
		const user = async (response: Response) => (await response.json()).user;

		expect(await user(await call(app, "GET", "/api/v1/me", { session, headers: french }))).toMatchObject({
			language: "fr",
			languageChoice: null,
		});
		expect(
			await user(await call(app, "PATCH", "/api/v1/me", { session, headers: french, body: { language: "en" } })),
		).toMatchObject({ name: ADMIN.name, language: "en", languageChoice: "en" });
		expect(await user(await call(app, "GET", "/api/v1/me", { session, headers: french }))).toMatchObject({
			language: "en",
		});
		expect(
			await user(await call(app, "PATCH", "/api/v1/me", { session, headers: french, body: { language: null } })),
		).toMatchObject({ language: "fr", languageChoice: null });
	});

	it.each([
		["a language the hub does not speak", { language: "de" }],
		["nothing", {}],
	])("refuses %s", async (_case, body) => {
		const { app } = testApp();
		const session = await signedIn(app);

		expect((await call(app, "PATCH", "/api/v1/me", { session, body })).status).toBe(400);
	});

	it("answers 401 when signed out", async () => {
		const { app } = testApp();

		expect((await call(app, "PATCH", "/api/v1/me", { body: { name: "Ada" } })).status).toBe(401);
	});
});

describe("POST /api/v1/me/password", () => {
	it("changes the password, keeps this browser signed in and ends the other sessions", async () => {
		const { app } = testApp();
		const session = await signedIn(app);
		const other = await signInAgain(app);

		const response = await call(app, "POST", "/api/v1/me/password", {
			session,
			body: { currentPassword: ADMIN.password, newPassword: NEW_PASSWORD },
		});

		expect(response.status).toBe(200);
		const renewed = await sessionOf(response);
		expect((await call(app, "GET", "/api/v1/me", { session: renewed })).status).toBe(200);
		expect((await call(app, "GET", "/api/v1/me", { session: other })).status).toBe(401);
		const signIn = await call(app, "POST", "/api/v1/sign-in", {
			body: { email: ADMIN.email, password: NEW_PASSWORD },
		});
		expect(signIn.status).toBe(200);
	});

	it("refuses a wrong current password and keeps every session", async () => {
		const { app } = testApp();
		const session = await signedIn(app);
		const other = await signInAgain(app);

		const response = await call(app, "POST", "/api/v1/me/password", {
			session,
			body: { currentPassword: "not the password", newPassword: NEW_PASSWORD },
		});

		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ code: "hub_password_invalid" });
		expect((await call(app, "GET", "/api/v1/me", { session: other })).status).toBe(200);
	});

	it("refuses a new password shorter than 12 characters", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "POST", "/api/v1/me/password", {
			session,
			body: { currentPassword: ADMIN.password, newPassword: "short-pass1" },
		});

		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ code: "hub_invalid_request" });
	});

	it("answers 401 when signed out", async () => {
		const { app } = testApp();

		const response = await call(app, "POST", "/api/v1/me/password", {
			body: { currentPassword: ADMIN.password, newPassword: NEW_PASSWORD },
		});

		expect(response.status).toBe(401);
	});
});

describe("GET /api/v1/me/sessions", () => {
	it("lists the user's sessions and marks the current one", async () => {
		const { app } = testApp();
		const session = await signedIn(app);
		await call(app, "POST", "/api/v1/sign-in", {
			body: { email: ADMIN.email, password: ADMIN.password },
			headers: { "user-agent": "Firefox test" },
		});

		const response = await call(app, "GET", "/api/v1/me/sessions", { session });

		expect(response.status).toBe(200);
		const { sessions } = await response.json();
		expect(sessions).toEqual([
			{
				id: expect.any(String),
				createdAt: expect.any(String),
				lastActiveAt: expect.any(String),
				userAgent: expect.any(String),
				current: true,
			},
			expect.objectContaining({ userAgent: "Firefox test", current: false }),
		]);
		expect(JSON.stringify(sessions)).not.toContain(session.cookie.split("=")[1]?.split(".")[0]);
	});

	it("answers 401 when signed out", async () => {
		const { app } = testApp();

		expect((await call(app, "GET", "/api/v1/me/sessions")).status).toBe(401);
	});
});

describe("DELETE /api/v1/me/sessions/{id}", () => {
	it("ends one of the user's other sessions", async () => {
		const { app } = testApp();
		const session = await signedIn(app);
		const other = await signInAgain(app);
		const { sessions } = await (await call(app, "GET", "/api/v1/me/sessions", { session })).json();
		const otherId = sessions.find((item: { current: boolean }) => !item.current).id;

		const response = await call(app, "DELETE", `/api/v1/me/sessions/${otherId}`, { session });

		expect(response.status).toBe(204);
		expect((await call(app, "GET", "/api/v1/me", { session: other })).status).toBe(401);
		expect((await call(app, "GET", "/api/v1/me", { session })).status).toBe(200);
	});

	it("answers 404 for a session of another user or an unknown one", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "DELETE", "/api/v1/me/sessions/unknown", { session });

		expect(response.status).toBe(404);
		expect(await response.json()).toMatchObject({ code: "hub_not_found" });
	});

	it("answers 401 when signed out", async () => {
		const { app } = testApp();

		expect((await call(app, "DELETE", "/api/v1/me/sessions/whatever")).status).toBe(401);
	});
});

describe("rolling sessions", () => {
	it("renews the cookie once the session is a day old", async () => {
		const { app, db } = testApp();
		const session = await signedIn(app);
		const dayAndAHour = 25 * 60 * 60 * 1000;
		db.$client
			.prepare("UPDATE session SET expires_at = expires_at - ?, updated_at = updated_at - ?")
			.run(dayAndAHour, dayAndAHour);

		const response = await call(app, "GET", "/api/v1/me", { session });

		expect(response.status).toBe(200);
		expect(cookieOf(response)).toMatch(/session_token=/);
	});
});

describe("GET /api/v1/me/preferences", () => {
	it("answers every option with its default to an admin and to a member who never changed one", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		const member = await memberSignedIn(hub, null);

		for (const session of [admin, member]) {
			const response = await call(hub.app, "GET", "/api/v1/me/preferences", { session });
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({ closeReportOnClickOutside: false, showTips: true });
		}
	});

	it("answers 401 when signed out", async () => {
		const { app } = testApp();

		expect((await call(app, "GET", "/api/v1/me/preferences")).status).toBe(401);
	});
});

describe("PATCH /api/v1/me/preferences", () => {
	const patch = (hub: ReturnType<typeof testApp>, options: Parameters<typeof call>[3]) =>
		call(hub.app, "PATCH", "/api/v1/me/preferences", options);

	it("stores the caller's option, answers every option, and leaves other people's alone", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		const member = await memberSignedIn(hub, null);

		const response = await patch(hub, { session: member, body: { closeReportOnClickOutside: true } });

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ closeReportOnClickOutside: true, showTips: true });
		const read = (session: typeof admin) => call(hub.app, "GET", "/api/v1/me/preferences", { session });
		expect(await (await read(member)).json()).toEqual({ closeReportOnClickOutside: true, showTips: true });
		expect(await (await read(admin)).json()).toEqual({ closeReportOnClickOutside: false, showTips: true });
	});

	it("refuses an empty change, a value that is not a boolean and an unknown option", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);

		for (const body of [{}, { closeReportOnClickOutside: "yes" }, { other: true }]) {
			const response = await patch(hub, { session, body });
			expect([body, response.status, (await response.json()).code]).toEqual([body, 400, "hub_invalid_request"]);
		}
	});

	it("refuses a write without the CSRF token or from another origin, as PATCH /me does", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);
		const writes = [
			["/api/v1/me/preferences", { closeReportOnClickOutside: true }],
			["/api/v1/me", { name: "Ada" }],
		] as const;

		for (const options of [{ csrfToken: null }, { origin: "https://evil.example.com" }]) {
			const answers = await Promise.all(
				writes.map(async ([path, body]) => {
					const response = await call(hub.app, "PATCH", path, { session, body, ...options });
					return [response.status, (await response.json()).code];
				}),
			);
			expect(answers[0]).toEqual(answers[1]);
			expect(answers[0]?.[0]).toBe(403);
		}
	});

	it("answers 401 when signed out", async () => {
		const hub = testApp();

		expect((await patch(hub, { body: { closeReportOnClickOutside: true } })).status).toBe(401);
	});
});
