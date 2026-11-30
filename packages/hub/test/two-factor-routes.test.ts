import { afterEach, describe, expect, it, vi } from "vitest";
import { listAudit } from "../src/server/audit.js";
import { twoFactor, user } from "../src/server/db/schema/index.js";
import {
	ADMIN,
	call,
	cookieOf,
	keyFor,
	MEMBER_PASSWORD,
	memberSignedIn,
	runJobs,
	sessionOf,
	signedIn,
	signInAgain,
	testApp,
	totpCode,
	turnOnTwoFactor,
} from "./helpers.js";

const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const MINUTE = 60_000;

afterEach(() => {
	vi.useRealTimers();
});

async function hubWithAdmin(options: { email?: boolean } = {}) {
	const hub = testApp(options);
	const admin = await signedIn(hub.app);
	return { hub, admin };
}

type Hub = ReturnType<typeof testApp>;

const signIn = (hub: Hub, email = ADMIN.email, password = ADMIN.password) =>
	call(hub.app, "POST", "/api/v1/sign-in", { body: { email, password } });

// The second step with the challenge cookie `challenge` sent back.
const secondStep = (hub: Hub, challenge: string, body: object) =>
	call(hub.app, "POST", "/api/v1/sign-in/two-factor", { headers: { cookie: challenge }, body });

const actions = (hub: Hub) => listAudit(hub.db, { group: "sign_in" }).entries.map((entry) => entry.action);

const setSecurity = (hub: Hub, admin: { cookie: string; csrfToken: string }, body: object) =>
	call(hub.app, "PATCH", "/api/v1/settings/security", { session: admin, body });

describe("GET /api/v1/me/two-factor and GET /api/v1/me", () => {
	it("answers two-factor off, not required, without recovery codes", async () => {
		const { hub, admin } = await hubWithAdmin();

		expect(await json(await call(hub.app, "GET", "/api/v1/me/two-factor", { session: admin }))).toEqual({
			status: 200,
			body: { enabled: false, required: false, recoveryCodesLeft: null },
		});
		const me = await json(await call(hub.app, "GET", "/api/v1/me", { session: admin }));
		expect(me.body.twoFactor).toEqual({ enabled: false, required: false });
	});
});

describe("turning two-factor on", () => {
	it("needs the password, then answers an otpauth URI with the hub name as issuer and the secret to type", async () => {
		const { hub, admin } = await hubWithAdmin();
		await call(hub.app, "PATCH", "/api/v1/settings/general", { session: admin, body: { hubName: "Acme bugs" } });

		const wrong = await call(hub.app, "POST", "/api/v1/me/two-factor/setup", {
			session: admin,
			body: { password: "wrong password!" },
		});
		const setup = await json(
			await call(hub.app, "POST", "/api/v1/me/two-factor/setup", {
				session: admin,
				body: { password: ADMIN.password },
			}),
		);

		expect((await json(wrong)).body.code).toBe("hub_password_invalid");
		expect(setup.status).toBe(200);
		const uri = new URL(setup.body.totpUri);
		expect(decodeURIComponent(setup.body.totpUri.split("?")[0])).toBe(`otpauth://totp/Acme bugs:${ADMIN.email}`);
		expect(uri.searchParams.get("issuer")).toBe("Acme bugs");
		expect(uri.searchParams.get("secret")).toBe(setup.body.secret);
		expect(setup.body.secret).toMatch(/^[A-Z2-7]+$/);
	});

	it("refuses a wrong code and stays off; a right code turns it on, ends the other sessions and answers the codes", async () => {
		const { hub, admin } = await hubWithAdmin({ email: true });
		const other = await signInAgain(hub.app);
		const setup = await json(
			await call(hub.app, "POST", "/api/v1/me/two-factor/setup", {
				session: admin,
				body: { password: ADMIN.password },
			}),
		);

		const wrong = await json(
			await call(hub.app, "POST", "/api/v1/me/two-factor/confirm", { session: admin, body: { code: "000000" } }),
		);
		const stillOff = await json(await call(hub.app, "GET", "/api/v1/me/two-factor", { session: admin }));
		const confirm = await call(hub.app, "POST", "/api/v1/me/two-factor/confirm", {
			session: admin,
			body: { code: totpCode(setup.body.secret) },
		});
		const body = await confirm.json();
		const now = { cookie: cookieOf(confirm), csrfToken: body.me.csrfToken };

		expect(wrong).toEqual({ status: 400, body: { code: "hub_two_factor_invalid", message: expect.any(String) } });
		expect(stillOff.body.enabled).toBe(false);
		expect(confirm.status).toBe(200);
		expect(body.me.twoFactor).toEqual({ enabled: true, required: false });
		expect(body.recoveryCodes).toHaveLength(10);
		expect(new Set(body.recoveryCodes).size).toBe(10);
		expect((await call(hub.app, "GET", "/api/v1/me", { session: other })).status).toBe(401);
		expect(await json(await call(hub.app, "GET", "/api/v1/me/two-factor", { session: now }))).toEqual({
			status: 200,
			body: { enabled: true, required: false, recoveryCodesLeft: 10 },
		});
		expect(actions(hub)).toContain("two_factor.enabled");
		expect(JSON.stringify(hub.db.select().from(twoFactor).all())).not.toContain(body.recoveryCodes[0]);
	});

	it("is refused to an API key: the two-factor routes are session only", async () => {
		const { hub, admin } = await hubWithAdmin();
		const key = await keyFor(hub.app, admin);

		const answer = await call(hub.app, "POST", "/api/v1/me/two-factor/setup", {
			key,
			body: { password: ADMIN.password },
		});

		expect((await json(answer)).body.code).toBe("hub_key_not_allowed");
	});
});

describe("recovery codes", () => {
	it("makes a new set with the password, as many as the setting says, and the old set stops working", async () => {
		const { hub, admin } = await hubWithAdmin();
		const on = await turnOnTwoFactor(hub.app, admin);
		await setSecurity(hub, on.session, { recoveryCodeCount: 12 });

		const wrong = await call(hub.app, "POST", "/api/v1/me/two-factor/recovery-codes", {
			session: on.session,
			body: { password: "wrong password!" },
		});
		const fresh = await json(
			await call(hub.app, "POST", "/api/v1/me/two-factor/recovery-codes", {
				session: on.session,
				body: { password: ADMIN.password },
			}),
		);

		expect((await json(wrong)).body.code).toBe("hub_password_invalid");
		expect(fresh.status).toBe(200);
		expect(fresh.body.recoveryCodes).toHaveLength(12);
		const challenge = cookieOf(await signIn(hub));
		expect((await secondStep(hub, challenge, { recoveryCode: on.recoveryCodes[0] })).status).toBe(401);
		expect((await secondStep(hub, challenge, { recoveryCode: fresh.body.recoveryCodes[0] })).status).toBe(200);
		expect(actions(hub)).toContain("two_factor.recovery_codes_regenerated");
	});
});

describe("signing in with two-factor", () => {
	it("answers { twoFactor: true } and no session to the right password, then a right code signs in", async () => {
		const { hub, admin } = await hubWithAdmin();
		const on = await turnOnTwoFactor(hub.app, admin);

		const first = await signIn(hub);
		const challenge = cookieOf(first);
		const firstBody = await first.json();
		const noSession = await call(hub.app, "GET", "/api/v1/me", { headers: { cookie: challenge } });
		const wrong = await json(await secondStep(hub, challenge, { code: "000000" }));
		const second = await secondStep(hub, challenge, { code: totpCode(on.secret) });
		const session = await sessionOf(second.clone());

		expect(first.status).toBe(200);
		expect(firstBody).toEqual({ twoFactor: true });
		expect(noSession.status).toBe(401);
		expect(wrong).toEqual({ status: 401, body: { code: "hub_two_factor_invalid", message: expect.any(String) } });
		expect((await second.json()).user.email).toBe(ADMIN.email);
		expect((await call(hub.app, "GET", "/api/v1/me", { session })).status).toBe(200);
		expect(actions(hub)).toEqual(expect.arrayContaining(["sign_in", "two_factor_failed"]));
	});

	it("takes a recovery code once, answering how many are left", async () => {
		const { hub, admin } = await hubWithAdmin();
		const on = await turnOnTwoFactor(hub.app, admin);
		const code = on.recoveryCodes[0] as string;

		const used = await json(await secondStep(hub, cookieOf(await signIn(hub)), { recoveryCode: code.toUpperCase() }));
		const again = await json(await secondStep(hub, cookieOf(await signIn(hub)), { recoveryCode: code }));

		expect(used.status).toBe(200);
		expect(used.body.recoveryCodesLeft).toBe(9);
		expect(again.body.code).toBe("hub_two_factor_invalid");
		const [entry] = listAudit(hub.db, { group: "sign_in" }).entries.filter(
			(row) => row.action === "two_factor.recovery_code_used",
		);
		expect(entry?.data).toEqual({ left: 9 });
	});

	it("needs a code after a sign-in link too, without a session before it", async () => {
		const { hub, admin } = await hubWithAdmin({ email: true });
		const on = await turnOnTwoFactor(hub.app, admin);
		await call(hub.app, "POST", "/api/v1/sign-in/link", { body: { email: ADMIN.email } });
		await hub.later.settled();
		await runJobs(hub);
		const link = hub.mailer.sent.at(-1)?.text.match(/sign-in\/link\/(\S+)/)?.[1] as string;

		const opened = await call(hub.app, "POST", "/api/v1/sign-in/link/verify", {
			body: { token: decodeURIComponent(link) },
		});
		const challenge = cookieOf(opened);

		expect(await opened.json()).toEqual({ twoFactor: true });
		expect(hub.db.$client.prepare("SELECT count(*) AS n FROM session").get()).toEqual({ n: 1 });
		expect((await call(hub.app, "GET", "/api/v1/me", { headers: { cookie: challenge } })).status).toBe(401);
		expect((await secondStep(hub, challenge, { code: totpCode(on.secret) })).status).toBe(200);
	});

	it("refuses the code once the challenge's lifetime, as set now, has passed", async () => {
		const { hub, admin } = await hubWithAdmin();
		const on = await turnOnTwoFactor(hub.app, admin);
		await setSecurity(hub, on.session, { twoFactorChallengeMinutes: 2 });
		const challenge = cookieOf(await signIn(hub));
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 3 * MINUTE });

		const late = await json(await secondStep(hub, challenge, { code: totpCode(on.secret) }));

		expect(late.body.code).toBe("hub_two_factor_invalid");
	});

	it("locks the second step after the failures the setting allows, for the time it says, audited once", async () => {
		const { hub, admin } = await hubWithAdmin();
		const on = await turnOnTwoFactor(hub.app, admin);
		await setSecurity(hub, on.session, { twoFactorMaxFailedCodes: 3, twoFactorLockoutMinutes: 1 });
		const challenge = cookieOf(await signIn(hub));

		for (const _ of [1, 2, 3]) expect((await secondStep(hub, challenge, { code: "000000" })).status).toBe(401);
		const lockedAnswer = await secondStep(hub, challenge, { code: totpCode(on.secret) });
		const locked = await json(lockedAnswer);
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 2 * MINUTE });
		const after = await secondStep(hub, challenge, { code: totpCode(on.secret) });

		expect(locked).toEqual({ status: 429, body: { code: "hub_sign_in_locked", message: expect.any(String) } });
		expect(Number(lockedAnswer.headers.get("retry-after"))).toBeGreaterThan(55);
		expect(Number(lockedAnswer.headers.get("retry-after"))).toBeLessThanOrEqual(60);
		expect(after.status).toBe(200);
		const audited = actions(hub);
		expect(audited.filter((action) => action === "two_factor_failed")).toHaveLength(3);
		expect(audited.filter((action) => action === "two_factor_locked")).toHaveLength(1);
		expect(hub.db.select({ count: twoFactor.failedVerificationCount }).from(twoFactor).get()).toEqual({ count: 0 });
	});

	it("lets one sign-in use every failure the setting allows, past Better Auth's own five a challenge", async () => {
		const { hub, admin } = await hubWithAdmin();
		const on = await turnOnTwoFactor(hub.app, admin);
		await setSecurity(hub, on.session, { twoFactorMaxFailedCodes: 10 });
		const challenge = cookieOf(await signIn(hub));

		for (let attempt = 0; attempt < 9; attempt++) {
			expect((await json(await secondStep(hub, challenge, { code: "000000" }))).body.code).toBe(
				"hub_two_factor_invalid",
			);
		}
		const right = await secondStep(hub, challenge, { code: totpCode(on.secret) });

		expect(right.status).toBe(200);
		expect(actions(hub).filter((action) => action === "two_factor_failed")).toHaveLength(9);
	});

	it("answers 401 without a challenge", async () => {
		const { hub } = await hubWithAdmin();

		expect((await json(await secondStep(hub, "", { code: "123456" }))).body.code).toBe("hub_two_factor_invalid");
	});
});

describe("turning two-factor off", () => {
	it("needs the password, ends the other sessions, answers Me and e-mails the person", async () => {
		const { hub, admin } = await hubWithAdmin({ email: true });
		const on = await turnOnTwoFactor(hub.app, admin);

		const wrong = await call(hub.app, "POST", "/api/v1/me/two-factor/disable", {
			session: on.session,
			body: { password: "wrong password!" },
		});
		const off = await call(hub.app, "POST", "/api/v1/me/two-factor/disable", {
			session: on.session,
			body: { password: ADMIN.password },
		});
		const body = await off.json();
		await runJobs(hub);

		expect((await json(wrong)).body.code).toBe("hub_password_invalid");
		expect(off.status).toBe(200);
		expect(body.twoFactor).toEqual({ enabled: false, required: false });
		expect(hub.db.select().from(twoFactor).all()).toEqual([]);
		expect((await signIn(hub).then((response) => response.json())).user.email).toBe(ADMIN.email);
		expect(hub.mailer.sent.at(-1)?.subject).toContain("Two-factor was turned off");
		expect(actions(hub)).toContain("two_factor.disabled");
	});
});

describe("two-factor required for admins", () => {
	it("is turned on only by an admin who uses two-factor", async () => {
		const { hub, admin } = await hubWithAdmin();

		const refused = await json(await setSecurity(hub, admin, { requireTwoFactorForAdmins: true }));
		const on = await turnOnTwoFactor(hub.app, admin);
		const accepted = await json(await setSecurity(hub, on.session, { requireTwoFactorForAdmins: true }));

		expect(refused).toEqual({ status: 409, body: { code: "hub_two_factor_required", message: expect.any(String) } });
		expect(accepted.body.requireTwoFactorForAdmins).toBe(true);
		const off = await call(hub.app, "POST", "/api/v1/me/two-factor/disable", {
			session: on.session,
			body: { password: ADMIN.password },
		});
		expect((await json(off)).body.code).toBe("hub_two_factor_required");
	});

	it("holds an admin without it on every route but GET /me, the two-factor routes and sign-out, keys included", async () => {
		const { hub, admin } = await hubWithAdmin();
		const member = await memberSignedIn(hub, {
			scope: "all",
			rights: { reports: "write", settings: "none", notifications: "none" },
		});
		const memberKey = await keyFor(hub.app, member, { password: MEMBER_PASSWORD });
		const on = await turnOnTwoFactor(hub.app, admin);
		await setSecurity(hub, on.session, { requireTwoFactorForAdmins: true });
		const document = await (await call(hub.app, "GET", "/api/v1/openapi.json")).json();
		const allowed = new Set([
			"get /api/v1/me",
			"get /api/v1/me/two-factor",
			"post /api/v1/me/two-factor/setup",
			"post /api/v1/me/two-factor/confirm",
			"post /api/v1/me/two-factor/disable",
			"post /api/v1/me/two-factor/recovery-codes",
			"post /api/v1/sign-out",
			"get /api/v1/setup",
		]);

		const memberId = (await (await call(hub.app, "GET", "/api/v1/me", { session: member })).json()).user.id;
		await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, { session: on.session, body: { role: "admin" } });
		const held = await call(hub.app, "GET", "/api/v1/me", { session: member });
		expect((await held.json()).twoFactor).toEqual({ enabled: false, required: true });

		for (const [path, operations] of Object.entries(document.paths) as [string, object][]) {
			for (const method of Object.keys(operations)) {
				// The health checks and the widget's endpoint stay outside the management API, for every caller.
				if (allowed.has(`${method} ${path}`) || !path.startsWith("/api/v1/") || path.includes("{publicKey}")) continue;
				const url = path.replace(/\{[^}]+\}/g, "1");
				const body = method === "get" ? undefined : {};
				const bySession = await call(hub.app, method.toUpperCase(), url, { session: member, body });
				const byKey = await call(hub.app, method.toUpperCase(), url, { key: memberKey, body });
				expect([`${method} ${path}`, (await bySession.json()).code]).toEqual([
					`${method} ${path}`,
					"hub_two_factor_required",
				]);
				expect([`${method} ${path}`, (await byKey.json()).code]).toEqual([
					`${method} ${path}`,
					"hub_two_factor_required",
				]);
			}
		}
		expect((await call(hub.app, "GET", "/api/v1/me/two-factor", { session: member })).status).toBe(200);
		expect((await call(hub.app, "GET", "/api/v1/me", { key: memberKey })).status).toBe(200);
	});

	it("leaves members alone", async () => {
		const { hub, admin } = await hubWithAdmin();
		const member = await memberSignedIn(hub, {
			scope: "all",
			rights: { reports: "read", settings: "none", notifications: "none" },
		});
		const on = await turnOnTwoFactor(hub.app, admin);
		await setSecurity(hub, on.session, { requireTwoFactorForAdmins: true });

		expect((await call(hub.app, "GET", "/api/v1/projects", { session: member })).status).toBe(200);
		expect((await (await call(hub.app, "GET", "/api/v1/me", { session: member })).json()).twoFactor).toEqual({
			enabled: false,
			required: false,
		});
	});
});

describe("DELETE /api/v1/users/{id}/two-factor", () => {
	it("turns another person's two-factor off, ends their sessions, e-mails and audits them; never one's own", async () => {
		const { hub, admin } = await hubWithAdmin({ email: true });
		const member = await memberSignedIn(hub, {
			scope: "all",
			rights: { reports: "read", settings: "none", notifications: "none" },
		});
		const memberOn = await turnOnTwoFactor(hub.app, member, MEMBER_PASSWORD);
		const memberId = (await (await call(hub.app, "GET", "/api/v1/me", { session: memberOn.session })).json()).user.id;
		const adminId = (await (await call(hub.app, "GET", "/api/v1/me", { session: admin })).json()).user.id;
		const team = await json(await call(hub.app, "GET", "/api/v1/users", { session: admin }));

		const self = await json(await call(hub.app, "DELETE", `/api/v1/users/${adminId}/two-factor`, { session: admin }));
		const reset = await call(hub.app, "DELETE", `/api/v1/users/${memberId}/two-factor`, { session: admin });
		const unknown = await call(hub.app, "DELETE", "/api/v1/users/nobody/two-factor", { session: admin });
		await runJobs(hub);

		expect(team.body.users.map((person: { twoFactor: boolean }) => person.twoFactor)).toEqual([false, true]);
		expect(self.body.code).toBe("hub_forbidden");
		expect(reset.status).toBe(204);
		expect(unknown.status).toBe(404);
		expect((await call(hub.app, "GET", "/api/v1/me", { session: memberOn.session })).status).toBe(401);
		expect(hub.db.select({ on: user.twoFactorEnabled }).from(user).all()).toEqual([{ on: false }, { on: false }]);
		expect(hub.mailer.sent.at(-1)?.text).toContain("an admin");
		const [entry] = listAudit(hub.db, { group: "sign_in" }).entries.filter((row) => row.action === "two_factor.reset");
		expect(entry).toMatchObject({ actor: { name: ADMIN.name }, target: { kind: "user", id: memberId } });
	});

	it("is for admins and sessions only", async () => {
		const { hub, admin } = await hubWithAdmin();
		const member = await memberSignedIn(hub, {
			scope: "all",
			rights: { reports: "read", settings: "none", notifications: "none" },
		});
		const key = await keyFor(hub.app, admin);

		expect((await call(hub.app, "DELETE", "/api/v1/users/x/two-factor", { session: member })).status).toBe(403);
		expect((await json(await call(hub.app, "DELETE", "/api/v1/users/x/two-factor", { key }))).body.code).toBe(
			"hub_key_not_allowed",
		);
	});
});
