import { describe, expect, it } from "vitest";
import { listAudit } from "../src/server/audit.js";
import { listRecurring } from "../src/server/jobs/inspect.js";
import { ensureRecurring } from "../src/server/jobs/recurring.js";
import { MailError } from "../src/server/notify/mailer.js";
import {
	DEFAULT_BACKUP_SETTINGS,
	DEFAULT_DELIVERY_SETTINGS,
	DEFAULT_GENERAL_SETTINGS,
	DEFAULT_PASSWORD_SETTINGS,
	DEFAULT_PRIVACY_SETTINGS,
	DEFAULT_SECURITY_SETTINGS,
} from "../src/shared/settings-values.js";
import { ADMIN, call, memberSignedIn, signedIn, TEST_SMTP_URL, testApp } from "./helpers.js";

const json = async (response: Response) => ({ status: response.status, body: await response.json() });

async function hubWithAdmin({ email = false }: { email?: boolean } = {}) {
	const hub = testApp({ email });
	const admin = await signedIn(hub.app);
	return { hub, admin };
}

describe("hub settings routes", () => {
	it.each([
		["GET", "/api/v1/settings/general", undefined],
		["PATCH", "/api/v1/settings/general", { hubName: "Acme" }],
		["GET", "/api/v1/settings/delivery", undefined],
		["PATCH", "/api/v1/settings/delivery", { concurrency: 2 }],
		["GET", "/api/v1/settings/privacy", undefined],
		["PATCH", "/api/v1/settings/privacy", { auditKeptDays: 60 }],
		["GET", "/api/v1/settings/passwords", undefined],
		["PATCH", "/api/v1/settings/passwords", { breachedCheck: true }],
		["GET", "/api/v1/settings/security", undefined],
		["PATCH", "/api/v1/settings/security", { apiKeysPerPerson: 3 }],
		["GET", "/api/v1/settings/backups", undefined],
		["PATCH", "/api/v1/settings/backups", { enabled: false }],
		["GET", "/api/v1/settings/email", undefined],
		["POST", "/api/v1/settings/email/test", undefined],
	])("%s %s is for admins only", async (method, path, body) => {
		const { hub } = await hubWithAdmin({ email: true });
		const member = await memberSignedIn(hub, {
			scope: "all",
			rights: { reports: "write", settings: "write", notifications: "write" },
		});

		expect(await json(await call(hub.app, method, path, { session: member, body }))).toEqual({
			status: 403,
			body: { code: "hub_forbidden", message: expect.any(String) },
		});
		expect((await call(hub.app, method, path, { body })).status).toBe(401);
	});

	it.each([
		["/api/v1/settings/general", { hubName: "Acme" }],
		["/api/v1/settings/delivery", { concurrency: 2 }],
	])("PATCH %s refuses a write without the hub's Origin or CSRF token", async (path, body) => {
		const { hub, admin } = await hubWithAdmin();

		expect(
			(await json(await call(hub.app, "PATCH", path, { session: admin, body, origin: "https://evil.example" }))).body
				.code,
		).toBe("hub_origin_refused");
		expect((await json(await call(hub.app, "PATCH", path, { session: admin, body, csrfToken: null }))).body.code).toBe(
			"hub_csrf_invalid",
		);
	});
});

describe("/api/v1/settings/general", () => {
	it("answers the default name, changes it trimmed, and GET /me carries it", async () => {
		const { hub, admin } = await hubWithAdmin();

		expect(await json(await call(hub.app, "GET", "/api/v1/settings/general", { session: admin }))).toEqual({
			status: 200,
			body: {
				hubName: "FixThisPlz",
				notificationRefreshSeconds: 30,
				notificationRetentionDays: 90,
				defaultLanguage: "en",
				tipsEnabled: true,
			},
		});
		expect(
			await json(
				await call(hub.app, "PATCH", "/api/v1/settings/general", { session: admin, body: { hubName: "  Acme bugs " } }),
			),
		).toEqual({ status: 200, body: { ...DEFAULT_GENERAL_SETTINGS, hubName: "Acme bugs" } });
		const me = await json(await call(hub.app, "GET", "/api/v1/me", { session: admin }));
		expect(me.body.hub).toEqual({ name: "Acme bugs", notificationRefreshSeconds: 30 });
	});

	it("hides the tips for everyone", async () => {
		const { hub, admin } = await hubWithAdmin();
		const body = { tipsEnabled: false };

		expect(await json(await call(hub.app, "PATCH", "/api/v1/settings/general", { session: admin, body }))).toEqual({
			status: 200,
			body: { ...DEFAULT_GENERAL_SETTINGS, tipsEnabled: false },
		});
	});

	it("changes the default language", async () => {
		const { hub, admin } = await hubWithAdmin();
		const body = { defaultLanguage: "fr" };

		expect(await json(await call(hub.app, "PATCH", "/api/v1/settings/general", { session: admin, body }))).toEqual({
			status: 200,
			body: { ...DEFAULT_GENERAL_SETTINGS, defaultLanguage: "fr" },
		});
	});

	it("changes the bell's refresh interval, which GET /me carries, and keeps notifications forever with null", async () => {
		const { hub, admin } = await hubWithAdmin();
		const body = { notificationRefreshSeconds: 120, notificationRetentionDays: null };

		expect(await json(await call(hub.app, "PATCH", "/api/v1/settings/general", { session: admin, body }))).toEqual({
			status: 200,
			body: { ...DEFAULT_GENERAL_SETTINGS, ...body },
		});
		const me = await json(await call(hub.app, "GET", "/api/v1/me", { session: admin }));
		expect(me.body.hub.notificationRefreshSeconds).toBe(120);
	});

	it.each([
		["an empty name", { hubName: "   " }],
		["a name too long", { hubName: "x".repeat(61) }],
		["an unknown field", { hubName: "Acme", colour: "red" }],
		["a refresh interval too short", { notificationRefreshSeconds: 9 }],
		["a refresh interval too long", { notificationRefreshSeconds: 601 }],
		["a refresh interval kept forever", { notificationRefreshSeconds: null }],
		["a retention too long", { notificationRetentionDays: 366 }],
		["a retention of no day", { notificationRetentionDays: 0 }],
		["a language the hub does not speak", { defaultLanguage: "de" }],
		["no default language", { defaultLanguage: null }],
		["nothing", {}],
	])("refuses %s", async (_case, body) => {
		const { hub, admin } = await hubWithAdmin();

		const answer = await json(await call(hub.app, "PATCH", "/api/v1/settings/general", { session: admin, body }));

		expect(answer).toEqual({ status: 400, body: { code: "hub_invalid_request", message: expect.any(String) } });
	});
});

describe("/api/v1/settings/delivery", () => {
	it("replaces /settings/notifications, which no longer answers", async () => {
		const { hub, admin } = await hubWithAdmin();
		expect((await call(hub.app, "GET", "/api/v1/settings/notifications", { session: admin })).status).toBe(404);
	});

	it("answers every value, then every value after a change", async () => {
		const { hub, admin } = await hubWithAdmin();

		expect(await json(await call(hub.app, "GET", "/api/v1/settings/delivery", { session: admin }))).toEqual({
			status: 200,
			body: DEFAULT_DELIVERY_SETTINGS,
		});
		const body = { maxAttempts: 3, retryDelaysSeconds: [60, 300], jobsRetentionDays: null };
		expect(await json(await call(hub.app, "PATCH", "/api/v1/settings/delivery", { session: admin, body }))).toEqual({
			status: 200,
			body: { ...DEFAULT_DELIVERY_SETTINGS, ...body },
		});
	});

	it.each([
		["attempts without the matching delays", { maxAttempts: 3 }, "retryDelaysSeconds"],
		["a value out of its bounds", { concurrency: 17 }, "concurrency"],
		["keep forever where it does not apply", { concurrency: null }, "concurrency"],
		["an unknown field", { colour: "red" }, "colour"],
		["nothing", {}, ""],
	])("refuses %s, naming the field", async (_case, body, field) => {
		const { hub, admin } = await hubWithAdmin();

		const answer = await json(await call(hub.app, "PATCH", "/api/v1/settings/delivery", { session: admin, body }));

		expect(answer).toEqual({
			status: 400,
			body: { code: "hub_invalid_request", message: expect.stringContaining(field) },
		});
		expect((await json(await call(hub.app, "GET", "/api/v1/settings/delivery", { session: admin }))).body).toEqual(
			DEFAULT_DELIVERY_SETTINGS,
		);
	});
});

const SERVER = {
	host: "smtp.example.com",
	port: 587,
	security: "starttls",
	user: "hub",
	password: "stored-smtp-secret",
	from: "Acme bugs <bugs@example.com>",
};
const DESCRIBED = {
	host: "smtp.example.com",
	port: 587,
	security: "starttls",
	user: "hub",
	from: "Acme bugs <bugs@example.com>",
	hasPassword: true,
};

describe("/api/v1/settings/email", () => {
	it("answers SMTP_URL's server read from the environment, never its user or password", async () => {
		const { hub, admin } = await hubWithAdmin({ email: true });
		const answer = await json(await call(hub.app, "GET", "/api/v1/settings/email", { session: admin }));
		expect(answer).toEqual({
			status: 200,
			body: {
				enabled: true,
				source: "environment",
				server: {
					host: "mail.example.com",
					port: 587,
					security: "starttls",
					user: null,
					from: "FixThisPlz <no-reply@bugs.example.com>",
					hasPassword: true,
				},
			},
		});
		const userInfo = new URL(TEST_SMTP_URL);
		expect(JSON.stringify(answer.body)).not.toContain(userInfo.username);
		expect(JSON.stringify(answer.body)).not.toContain(userInfo.password);
	});

	it("is off without a mail server, then stores one, keeps its password unless replaced, and removes it", async () => {
		const { hub, admin } = await hubWithAdmin();
		const get = async () => (await json(await call(hub.app, "GET", "/api/v1/settings/email", { session: admin }))).body;
		expect(await get()).toEqual({ enabled: false, source: "none", server: null });

		const saved = await json(await call(hub.app, "PUT", "/api/v1/settings/email", { session: admin, body: SERVER }));
		expect(saved).toEqual({ status: 200, body: { enabled: true, source: "settings", server: DESCRIBED } });
		const { password: _kept, ...withoutPassword } = SERVER;
		const from = "bugs@example.com";
		await call(hub.app, "PUT", "/api/v1/settings/email", { session: admin, body: { ...withoutPassword, from } });
		expect(await get()).toMatchObject({ server: { from, hasPassword: true } });
		await call(hub.app, "PUT", "/api/v1/settings/email", {
			session: admin,
			body: { ...withoutPassword, password: null },
		});
		expect(await get()).toMatchObject({ server: { hasPassword: false } });
		expect(JSON.stringify(hub.logs)).not.toContain(SERVER.password);

		expect((await call(hub.app, "DELETE", "/api/v1/settings/email", { session: admin })).status).toBe(204);
		expect(await get()).toEqual({ enabled: false, source: "none", server: null });
	});

	it("asks for the password again before the stored one goes to another host, and sends nothing there", async () => {
		const { hub, admin } = await hubWithAdmin();
		await call(hub.app, "PUT", "/api/v1/settings/email", { session: admin, body: SERVER });
		const { password: _kept, ...withoutPassword } = SERVER;
		const moved = { ...withoutPassword, host: "attacker.example", port: 25, security: "none" };

		const answer = await json(await call(hub.app, "PUT", "/api/v1/settings/email", { session: admin, body: moved }));
		expect(answer).toEqual({ status: 400, body: { code: "hub_invalid_request", message: expect.any(String) } });

		await call(hub.app, "POST", "/api/v1/settings/email/test", { session: admin });
		expect(hub.mailerBuilds).toMatchObject([{ options: { host: SERVER.host } }]);
		expect(JSON.stringify(hub.mailerBuilds)).not.toContain("attacker.example");
	});

	it("sends with a saved server at once, without a restart", async () => {
		const { hub, admin } = await hubWithAdmin();
		await call(hub.app, "PUT", "/api/v1/settings/email", { session: admin, body: SERVER });

		const test = await json(await call(hub.app, "POST", "/api/v1/settings/email/test", { session: admin }));

		expect(test).toEqual({ status: 200, body: { ok: true } });
		expect(hub.mailerBuilds).toMatchObject([{ from: SERVER.from, options: { host: SERVER.host, port: 587 } }]);
		expect(hub.mailer.sent).toMatchObject([{ to: ADMIN.email }]);
	});

	it.each([
		["an invalid host", { ...SERVER, host: "smtp://x" }],
		["port 0", { ...SERVER, port: 0 }],
		["an unknown security", { ...SERVER, security: "ssl" }],
		["a sender that is not an address", { ...SERVER, from: "Acme" }],
	])("refuses %s", async (_case, body) => {
		const { hub, admin } = await hubWithAdmin();
		const answer = await json(await call(hub.app, "PUT", "/api/v1/settings/email", { session: admin, body }));
		expect(answer).toEqual({ status: 400, body: { code: "hub_invalid_request", message: expect.any(String) } });
		expect(JSON.stringify(answer.body)).not.toContain(SERVER.password);
	});

	it.each([
		["PUT", SERVER],
		["DELETE", undefined],
	])("refuses %s while SMTP_URL sets the server", async (method, body) => {
		const { hub, admin } = await hubWithAdmin({ email: true });
		expect(await json(await call(hub.app, method, "/api/v1/settings/email", { session: admin, body }))).toEqual({
			status: 409,
			body: { code: "hub_email_from_environment", message: expect.any(String) },
		});
	});

	it.each([
		["PUT", SERVER],
		["DELETE", undefined],
	])("%s refuses a member, and a write without the hub's Origin or CSRF token", async (method, body) => {
		const { hub, admin } = await hubWithAdmin();
		const member = await memberSignedIn(hub, {
			scope: "all",
			rights: { reports: "write", settings: "write", notifications: "write" },
		});
		const path = "/api/v1/settings/email";
		expect((await call(hub.app, method, path, { session: member, body })).status).toBe(403);
		expect((await call(hub.app, method, path, { body })).status).toBe(401);
		const evil = await json(
			await call(hub.app, method, path, { session: admin, body, origin: "https://evil.example" }),
		);
		expect(evil.body.code).toBe("hub_origin_refused");
		expect((await json(await call(hub.app, method, path, { session: admin, body, csrfToken: null }))).body.code).toBe(
			"hub_csrf_invalid",
		);
	});

	it("sends a test e-mail to the caller at once, and answers an SMTP failure as not ok", async () => {
		const { hub, admin } = await hubWithAdmin({ email: true });

		expect(await json(await call(hub.app, "POST", "/api/v1/settings/email/test", { session: admin }))).toEqual({
			status: 200,
			body: { ok: true },
		});
		expect(hub.mailer.sent).toMatchObject([{ to: ADMIN.email, subject: "[FixThisPlz] Test e-mail" }]);

		hub.mailer.failures.push(new MailError("SMTP 535", true));
		expect(await json(await call(hub.app, "POST", "/api/v1/settings/email/test", { session: admin }))).toEqual({
			status: 200,
			body: { ok: false, error: "SMTP 535" },
		});
	});

	it("refuses the test without a mail server", async () => {
		const { hub, admin } = await hubWithAdmin();

		expect(await json(await call(hub.app, "POST", "/api/v1/settings/email/test", { session: admin }))).toEqual({
			status: 409,
			body: { code: "hub_email_disabled", message: expect.any(String) },
		});
	});

	it("no longer lists failed e-mails: the Jobs view does", async () => {
		const { hub, admin } = await hubWithAdmin();
		expect((await call(hub.app, "GET", "/api/v1/settings/email/failures", { session: admin })).status).toBe(404);
	});
});

describe.each([
	["/api/v1/settings/privacy", "privacy", DEFAULT_PRIVACY_SETTINGS, { doneReportsKeptMonths: 24, auditKeptDays: null }],
	["/api/v1/settings/backups", "backups", DEFAULT_BACKUP_SETTINGS, { enabled: false, dailyKept: null }],
	[
		"/api/v1/settings/passwords",
		"passwords",
		DEFAULT_PASSWORD_SETTINGS,
		{ breachedCheck: true, breachedTimeoutSeconds: 5 },
	],
	[
		"/api/v1/settings/security",
		"security",
		DEFAULT_SECURITY_SETTINGS,
		{
			apiKeysPerPerson: 3,
			apiKeyMaxLifetimeDays: null,
			invalidKeysWindowMinutes: 60,
			twoFactorMaxFailedCodes: 8,
			twoFactorLockoutMinutes: 60,
			twoFactorChallengeMinutes: 5,
			recoveryCodeCount: 12,
		},
	],
])("%s", (path, section, defaults, body) => {
	it("answers the defaults, then the change, audited with each value's from and to", async () => {
		const { hub, admin } = await hubWithAdmin();
		expect(await json(await call(hub.app, "GET", path, { session: admin }))).toEqual({ status: 200, body: defaults });

		expect(await json(await call(hub.app, "PATCH", path, { session: admin, body }))).toEqual({
			status: 200,
			body: { ...defaults, ...body },
		});

		const [entry] = listAudit(hub.db, { group: "settings" }).entries;
		const changes = Object.fromEntries(
			Object.entries(body).map(([key, to]) => [key, { from: defaults[key as keyof typeof defaults], to }]),
		);
		expect(entry).toMatchObject({
			action: "settings.changed",
			actor: { name: ADMIN.name },
			data: { section, changes },
		});
	});

	it("refuses a value out of its bounds, an unknown field and nothing, and audits nothing", async () => {
		const { hub, admin } = await hubWithAdmin();
		for (const wrong of [
			{ auditKeptDays: 29 },
			{ dailyKept: 91 },
			{ breachedTimeoutSeconds: 11 },
			{ apiKeyRequestsPerMinute: 9 },
			{ twoFactorMaxFailedCodes: 2 },
			{ twoFactorLockoutMinutes: 1441 },
			{ twoFactorChallengeMinutes: 31 },
			{ recoveryCodeCount: 4 },
			{ keyCheck: "x" },
			{ colour: "red" },
			{},
		]) {
			const answer = await json(await call(hub.app, "PATCH", path, { session: admin, body: wrong }));
			expect(answer.status).toBe(400);
		}
		expect(listAudit(hub.db, { group: "settings" }).entries).toEqual([]);
	});
});

describe("/api/v1/settings/security", () => {
	it("never answers nor overwrites the key check stored beside its values", async () => {
		const { hub, admin } = await hubWithAdmin();
		const keyCheck = () =>
			hub.db.$client.prepare("SELECT value_json AS value FROM settings WHERE key = 'security.keyCheck'").get() as {
				value: string;
			};
		hub.db.$client.exec(`INSERT INTO settings (key, value_json) VALUES ('security.keyCheck', '"sealed"')`);
		const before = keyCheck();

		const answer = await json(await call(hub.app, "GET", "/api/v1/settings/security", { session: admin }));
		await call(hub.app, "PATCH", "/api/v1/settings/security", { session: admin, body: { apiKeysPerPerson: 2 } });

		expect(Object.keys(answer.body)).not.toContain("keyCheck");
		expect(keyCheck()).toEqual(before);
	});
});

describe("PATCH /api/v1/settings/delivery maintenanceHourUtc", () => {
	it("moves the waiting maintenance to the new hour", async () => {
		const { hub, admin } = await hubWithAdmin();
		ensureRecurring(hub.db, new Date());

		await call(hub.app, "PATCH", "/api/v1/settings/delivery", { session: admin, body: { maintenanceHourUtc: 17 } });

		const [maintenance] = listRecurring(hub.db, new Date());
		expect(new Date(maintenance?.nextRunAt ?? 0).getUTCHours()).toBe(17);
	});
});

describe("settings.changed", () => {
	it("records the general and delivery changes, only the values that changed", async () => {
		const { hub, admin } = await hubWithAdmin();
		await call(hub.app, "PATCH", "/api/v1/settings/general", {
			session: admin,
			body: { hubName: "Acme", notificationRefreshSeconds: 30 },
		});
		await call(hub.app, "PATCH", "/api/v1/settings/delivery", { session: admin, body: { maintenanceHourUtc: 5 } });

		expect(listAudit(hub.db, { group: "settings" }).entries.map((entry) => entry.data)).toEqual([
			{ section: "delivery", changes: { maintenanceHourUtc: { from: 3, to: 5 } } },
			{ section: "general", changes: { hubName: { from: "FixThisPlz", to: "Acme" } } },
		]);
	});

	it("records a saved mail server with whether its password changed, never the password", async () => {
		const { hub, admin } = await hubWithAdmin();
		await call(hub.app, "PUT", "/api/v1/settings/email", { session: admin, body: SERVER });
		await call(hub.app, "DELETE", "/api/v1/settings/email", { session: admin });

		const entries = listAudit(hub.db, { group: "settings" }).entries;
		expect(entries.map((entry) => [entry.action, entry.data])).toEqual([
			["email.server_removed", {}],
			["email.server_saved", { host: "smtp.example.com", port: 587, security: "starttls", passwordChanged: true }],
		]);
		expect(JSON.stringify(entries)).not.toContain(SERVER.password);
	});
});
