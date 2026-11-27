import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isBreached, PWNED_RANGE_URL } from "../src/server/auth/breached-passwords.js";
import { changePasswordSettings } from "../src/server/settings.js";
import { ADMIN, call, HUB_URL, rangeService, runJobs, SETUP_CODE, signedIn, testApp } from "./helpers.js";

const BREACHED = "password1234 is common";
const FRESH = "a brand new battery staple";
const sha1 = (password: string) => createHash("sha1").update(password).digest("hex").toUpperCase();

describe("isBreached", () => {
	it("sends only the first 5 characters of the SHA-1, padded, and compares the suffixes locally", async () => {
		const service = rangeService(BREACHED);

		expect(await isBreached(BREACHED, service.fetch, 1000)).toBe(true);
		expect(await isBreached(FRESH, service.fetch, 1000)).toBe(false);

		const [first, second] = service.requests;
		expect(first?.url).toBe(`${PWNED_RANGE_URL}${sha1(BREACHED).slice(0, 5)}`);
		expect(second?.url).toBe(`${PWNED_RANGE_URL}${sha1(FRESH).slice(0, 5)}`);
		expect(first?.headers.get("add-padding")).toBe("true");
		const sent = JSON.stringify(service.requests.map(({ url, headers }) => [url, [...headers]]));
		for (const secret of [BREACHED, FRESH, sha1(BREACHED).slice(5), sha1(FRESH).slice(5)]) {
			expect(sent).not.toContain(secret);
		}
	});

	it("ignores a padding line of count 0 that matches the suffix", async () => {
		const service = rangeService();
		service.answer = async () => new Response(`${sha1(FRESH).slice(5)}:0\r\nABCDEF:3`);

		expect(await isBreached(FRESH, service.fetch, 1000)).toBe(false);
	});

	it("throws when the service answers an error or does not answer in time", async () => {
		const failing = rangeService();
		failing.answer = async () => new Response("down", { status: 503 });
		const silent = rangeService();
		silent.answer = (_url, init) =>
			new Promise((_answer, refuse) => init.signal?.addEventListener("abort", () => refuse(init.signal?.reason)));

		await expect(isBreached(FRESH, failing.fetch, 1000)).rejects.toThrow("HTTP 503");
		await expect(isBreached(FRESH, silent.fetch, 20)).rejects.toThrow();
	});
});

/** A hub with its admin signed in and the check on (or off), asking a `rangeService()` that knows `BREACHED`. */
async function hubWith({ check = true, email = false } = {}) {
	const service = rangeService(BREACHED);
	const hub = testApp({ fetchOutside: service.fetch, email });
	const admin = await signedIn(hub.app);
	changePasswordSettings(hub.db, { breachedCheck: check });
	return { ...hub, service, admin };
}

type Hub = Awaited<ReturnType<typeof hubWith>>;
const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const refused = { status: 400, body: { code: "hub_password_breached", message: expect.stringMatching(/data breach/) } };

let invited = 0;
async function invitationToken(hub: Hub): Promise<string> {
	invited += 1;
	const response = await call(hub.app, "POST", "/api/v1/invitations", {
		session: hub.admin,
		body: { email: `nora${invited}@example.com`, role: "admin" },
	});
	return ((await response.json()) as { link: string }).link.split("/").at(-1) ?? "";
}

async function resetToken(hub: Hub): Promise<string> {
	await call(hub.app, "POST", "/api/v1/password/forgot", { body: { email: ADMIN.email } });
	await hub.later.settled();
	await runJobs(hub);
	const match = hub.mailer.sent.at(-1)?.text.match(new RegExp(`${HUB_URL}/reset-password/(\\S+)`));
	return decodeURIComponent(match?.[1] ?? "");
}

// Each place a password is chosen, sending `password`.
const choosers = {
	"accepting an invitation": async (hub: Hub, password: string) =>
		call(hub.app, "POST", `/api/v1/invitations/accept/${await invitationToken(hub)}`, {
			body: { name: "Nora Newcomer", password },
		}),
	"changing one's password": (hub: Hub, password: string) =>
		call(hub.app, "POST", "/api/v1/me/password", {
			session: hub.admin,
			body: { currentPassword: ADMIN.password, newPassword: password },
		}),
	"a password reset": async (hub: Hub, password: string) =>
		call(hub.app, "POST", "/api/v1/password/reset", { body: { token: await resetToken(hub), password } }),
};

describe.each(Object.entries(choosers))("the check when %s", (_name, choose) => {
	it("refuses a breached password while it is on, and accepts a fresh one", async () => {
		const hub = await hubWith({ email: true });

		expect(await json(await choose(hub, BREACHED))).toEqual(refused);
		expect((await choose(hub, FRESH)).ok).toBe(true);
	});

	it("asks nothing outside while it is off", async () => {
		const hub = await hubWith({ check: false, email: true });

		expect((await choose(hub, BREACHED)).ok).toBe(true);
		expect(hub.service.requests).toEqual([]);
	});

	it("accepts the password and logs a warning without it when the service fails", async () => {
		const hub = await hubWith({ email: true });
		hub.service.answer = async () => new Response("down", { status: 503 });

		expect((await choose(hub, BREACHED)).ok).toBe(true);
		const warnings = hub.logs.filter((entry) => entry.message === "breached-password check failed");
		expect(warnings).toEqual([{ level: "warn", message: "breached-password check failed", reason: "HTTP 503" }]);
		const logged = JSON.stringify(hub.logs);
		expect(logged).not.toContain(BREACHED);
		expect(logged).not.toContain(sha1(BREACHED).slice(5));
	});
});

describe("the check when changing one's password with a wrong current one", () => {
	it("refuses the current password and asks nothing outside", async () => {
		const hub = await hubWith();

		const response = await call(hub.app, "POST", "/api/v1/me/password", {
			session: hub.admin,
			body: { currentPassword: "not the current password", newPassword: BREACHED },
		});

		expect(await json(response)).toEqual({
			status: 400,
			body: { code: "hub_password_invalid", message: expect.any(String) },
		});
		expect(hub.service.requests).toEqual([]);
	});
});

describe("the check at setup", () => {
	const setup = (hub: ReturnType<typeof testApp>, password: string, code = SETUP_CODE) =>
		call(hub.app, "POST", "/api/v1/setup", { body: { ...ADMIN, code, password } });

	it("refuses a breached password while it is on, and asks nothing for a wrong setup code", async () => {
		const service = rangeService(BREACHED);
		const hub = testApp({ fetchOutside: service.fetch });
		changePasswordSettings(hub.db, { breachedCheck: true });

		expect((await setup(hub, BREACHED, "wrong code")).status).toBe(403);
		expect(service.requests).toEqual([]);
		expect(await json(await setup(hub, BREACHED))).toEqual(refused);
		expect((await setup(hub, FRESH)).status).toBe(201);
	});

	it("asks nothing outside while it is off, as on a new hub", async () => {
		const service = rangeService(BREACHED);
		const hub = testApp({ fetchOutside: service.fetch });

		expect((await setup(hub, BREACHED)).status).toBe(201);
		expect(service.requests).toEqual([]);
	});
});

describe("the check's timeout", () => {
	it("waits the seconds set, then accepts the password", async () => {
		const hub = await hubWith();
		changePasswordSettings(hub.db, { breachedTimeoutSeconds: 1 });
		hub.service.answer = (_url, init) =>
			new Promise((_answer, refuse) => init.signal?.addEventListener("abort", () => refuse(init.signal?.reason)));
		const started = Date.now();

		const response = await choosers["changing one's password"](hub, BREACHED);

		expect(response.ok).toBe(true);
		expect(Date.now() - started).toBeGreaterThanOrEqual(900);
		expect(hub.logs).toContainEqual({ level: "warn", message: "breached-password check failed", reason: "timed out" });
	});
});
