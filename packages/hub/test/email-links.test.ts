import { describe, expect, it } from "vitest";
import { jobs, verification } from "../src/server/db/schema/index.js";
import { changeDeliverySettings } from "../src/server/settings.js";
import { ADMIN, call, HUB_URL, runJobs, signedIn, testApp } from "./helpers.js";

const MINUTE = 60_000;
const NEW_PASSWORD = "a brand new battery staple";

/** A test hub with its admin signed in. */
async function hubWith(options: { email?: boolean } = {}) {
	const hub = testApp(options);
	return { ...hub, session: await signedIn(hub.app) };
}

type Hub = Awaited<ReturnType<typeof hubWith>>;

/** Asks for a link on `path`, then waits for the work done once the answer is sent. */
async function askFor(hub: Hub, path: string, email: string, address?: string): Promise<Response> {
	const response = await call(hub.app, "POST", path, { body: { email }, address });
	await hub.later.settled();
	return response;
}
const forgot = (hub: Hub, email: string, address?: string) => askFor(hub, "/api/v1/password/forgot", email, address);
const askLink = (hub: Hub, email: string, address?: string) => askFor(hub, "/api/v1/sign-in/link", email, address);
const reset = (hub: Hub, token: string, password = NEW_PASSWORD) =>
	call(hub.app, "POST", "/api/v1/password/reset", { body: { token, password } });
const verify = (hub: Hub, token: string) => call(hub.app, "POST", "/api/v1/sign-in/link/verify", { body: { token } });
const signIn = (hub: Hub, password: string) =>
	call(hub.app, "POST", "/api/v1/sign-in", { body: { email: ADMIN.email, password } });

const emailJobs = (hub: Hub) =>
	hub.db
		.select()
		.from(jobs)
		.all()
		.filter((job) => job.kind === "email.send");

/** Runs the queue and answers the token of the last e-mail's link on `path` (`reset-password`, `sign-in/link`). */
async function sentToken(hub: Hub, path: string): Promise<string> {
	await runJobs(hub);
	const email = hub.mailer.sent.at(-1);
	const match = email?.text.match(new RegExp(`${HUB_URL}/${path}/(\\S+)`));
	if (!match?.[1]) throw new Error(`No ${path} link in the last e-mail`);
	return decodeURIComponent(match[1]);
}

/** Makes every link issued so far `minutes` old. */
const ageLinks = (hub: Hub, minutes: number) =>
	hub.db
		.update(verification)
		.set({ createdAt: new Date(Date.now() - minutes * MINUTE) })
		.run();

describe("GET /api/v1/sign-in/options", () => {
	it("offers the e-mailed links only while e-mail is on, never cached", async () => {
		const off = testApp();
		const on = testApp({ email: true });

		const offAnswer = await call(off.app, "GET", "/api/v1/sign-in/options");
		const onAnswer = await call(on.app, "GET", "/api/v1/sign-in/options");

		expect(await offAnswer.json()).toEqual({ emailLinks: false });
		expect(await onAnswer.json()).toEqual({ emailLinks: true });
		expect(onAnswer.headers.get("cache-control")).toBe("no-store");
	});
});

describe("asking for a link", () => {
	for (const [name, ask, path, template] of [
		["POST /password/forgot", forgot, "reset-password", "passwordReset"],
		["POST /sign-in/link", askLink, "sign-in/link", "signInLink"],
	] as const) {
		it(`${name} e-mails a known address its link, the token sealed while queued`, async () => {
			const hub = await hubWith({ email: true });

			const response = await ask(hub, ADMIN.email.toUpperCase());

			expect(response.status).toBe(202);
			const [queued] = emailJobs(hub);
			expect(queued?.payload).toMatchObject({ template, sealedToken: expect.stringMatching(/^v1\./) });
			const token = await sentToken(hub, path);
			expect(JSON.stringify(queued?.payload)).not.toContain(token);
			expect(hub.mailer.sent.at(-1)?.to).toBe(ADMIN.email);
			expect(emailJobs(hub)[0]?.payload).toEqual({ template, userId: expect.any(String) });
		});

		it(`${name} answers an unknown address the same, and queues nothing`, async () => {
			const hub = await hubWith({ email: true });

			const known = await ask(hub, ADMIN.email);
			const unknown = await ask(hub, "nobody@example.com");

			expect(unknown.status).toBe(known.status);
			expect(await unknown.text()).toBe(await known.text());
			expect(emailJobs(hub)).toHaveLength(1);
		});

		it(`${name} is refused while e-mail is off, and for what is not an e-mail`, async () => {
			const off = await hubWith();
			const on = await hubWith({ email: true });

			const disabled = await ask(off, ADMIN.email);
			const invalid = await ask(on, "not an address");

			expect(disabled.status).toBe(409);
			expect(await disabled.json()).toMatchObject({ code: "hub_email_disabled" });
			expect(invalid.status).toBe(400);
			expect(emailJobs(off)).toEqual([]);
		});
	}

	// Spec §6.2: the answer never reveals whether an account uses the address, by its time neither.
	it.each([["/api/v1/password/forgot"], ["/api/v1/sign-in/link"]])(
		"POST %s answers before issuing the link, so a known address is not slower",
		async (path) => {
			const hub = await hubWith({ email: true });

			const response = await call(hub.app, "POST", path, { body: { email: ADMIN.email } });

			expect(response.status).toBe(202);
			expect(hub.db.select().from(verification).all()).toEqual([]);
			expect(emailJobs(hub)).toEqual([]);
			await hub.later.settled();
			expect(hub.db.select().from(verification).all()).toHaveLength(1);
			expect(emailJobs(hub)).toHaveLength(1);
		},
	);

	it("sends at most 3 links per address in 15 minutes, answering the same", async () => {
		const hub = await hubWith({ email: true });
		for (let i = 0; i < 3; i++) await (i % 2 ? forgot : askLink)(hub, ADMIN.email, `203.0.113.${i + 10}`);

		const fourth = await forgot(hub, ADMIN.email, "198.51.100.9");

		expect(fourth.status).toBe(202);
		expect(emailJobs(hub)).toHaveLength(3);
	});

	it("refuses an 11th request from one client address in 15 minutes", async () => {
		const hub = await hubWith({ email: true });
		for (let i = 0; i < 10; i++) {
			expect((await askLink(hub, `person${i}@example.com`, "203.0.113.7")).status).toBe(202);
		}

		const refused = await forgot(hub, ADMIN.email, "203.0.113.7");
		const elsewhere = await forgot(hub, ADMIN.email, "198.51.100.9");

		expect(refused.status).toBe(429);
		expect(await refused.json()).toMatchObject({ code: "hub_rate_limited" });
		expect(elsewhere.status).toBe(202);
	});

	it("needs the hub's own origin", async () => {
		const hub = await hubWith({ email: true });

		const response = await call(hub.app, "POST", "/api/v1/password/forgot", {
			body: { email: ADMIN.email },
			origin: "https://evil.example",
		});

		expect(response.status).toBe(403);
		expect(emailJobs(hub)).toEqual([]);
	});

	it("does not e-mail a link that expired while it waited in the queue", async () => {
		const hub = await hubWith({ email: true });
		await forgot(hub, ADMIN.email);

		await runJobs(hub, { advanceMs: 31 * MINUTE });

		expect(hub.mailer.sent).toEqual([]);
		expect(emailJobs(hub)[0]?.doneAt).not.toBeNull();
	});
});

describe("POST /api/v1/password/reset", () => {
	it("changes the password, ends every session and says so by e-mail", async () => {
		const hub = await hubWith({ email: true });
		await forgot(hub, ADMIN.email);
		const token = await sentToken(hub, "reset-password");

		const response = await reset(hub, token);

		expect(response.status).toBe(204);
		expect((await call(hub.app, "GET", "/api/v1/me", { session: hub.session })).status).toBe(401);
		expect((await signIn(hub, ADMIN.password)).status).toBe(401);
		expect((await signIn(hub, NEW_PASSWORD)).status).toBe(200);
		await runJobs(hub);
		expect(hub.mailer.sent.at(-1)?.subject).toBe("[FixThisPlz] Your password was changed");
	});

	it("works once", async () => {
		const hub = await hubWith({ email: true });
		await forgot(hub, ADMIN.email);
		const token = await sentToken(hub, "reset-password");
		await reset(hub, token);

		const again = await reset(hub, token, "yet another battery staple");

		expect(again.status).toBe(400);
		expect(await again.json()).toMatchObject({ code: "hub_link_invalid" });
	});

	it("refuses an unknown token, and a password too short, changing nothing", async () => {
		const hub = await hubWith({ email: true });
		await forgot(hub, ADMIN.email);
		const token = await sentToken(hub, "reset-password");

		const unknown = await reset(hub, "not-a-token");
		const short = await reset(hub, token, "short");

		expect(await unknown.json()).toMatchObject({ code: "hub_link_invalid" });
		expect(short.status).toBe(400);
		expect(await short.json()).toMatchObject({ code: "hub_invalid_request" });
		expect((await signIn(hub, ADMIN.password)).status).toBe(200);
	});

	it("refuses a link older than its lifetime, which applies to the links already sent", async () => {
		const hub = await hubWith({ email: true });
		await forgot(hub, ADMIN.email);
		const first = await sentToken(hub, "reset-password");
		await forgot(hub, ADMIN.email);
		const second = await sentToken(hub, "reset-password");
		ageLinks(hub, 31);

		const expired = await reset(hub, first);
		changeDeliverySettings(hub.db, { authLinkMinutes: 60 });
		const longer = await reset(hub, second);

		expect(expired.status).toBe(400);
		expect(await expired.json()).toMatchObject({ code: "hub_link_invalid" });
		expect(longer.status).toBe(204);
	});
});

describe("POST /api/v1/sign-in/link/verify", () => {
	it("signs in with the link once, keeping the password", async () => {
		const hub = await hubWith({ email: true });
		await askLink(hub, ADMIN.email);
		const token = await sentToken(hub, "sign-in/link");

		const response = await verify(hub, token);

		expect(response.status).toBe(200);
		const me = (await response.json()) as { user: { email: string }; csrfToken: string };
		expect(me.user.email).toBe(ADMIN.email);
		const cookie = response.headers
			.getSetCookie()
			.map((line) => line.split(";")[0])
			.join("; ");
		const session = { cookie, csrfToken: me.csrfToken };
		expect((await call(hub.app, "GET", "/api/v1/me", { session })).status).toBe(200);
		expect((await call(hub.app, "GET", "/api/v1/me", { session: hub.session })).status).toBe(200);
		expect((await signIn(hub, ADMIN.password)).status).toBe(200);
		const again = await verify(hub, token);
		expect(again.status).toBe(400);
		expect(await again.json()).toMatchObject({ code: "hub_link_invalid" });
	});

	it("refuses an unknown token and a link older than its lifetime", async () => {
		const hub = await hubWith({ email: true });
		await askLink(hub, ADMIN.email);
		const token = await sentToken(hub, "sign-in/link");
		changeDeliverySettings(hub.db, { authLinkMinutes: 5 });
		ageLinks(hub, 6);

		for (const response of [await verify(hub, "not-a-token"), await verify(hub, token)]) {
			expect(response.status).toBe(400);
			expect(await response.json()).toMatchObject({ code: "hub_link_invalid" });
			expect(response.headers.getSetCookie()).toEqual([]);
		}
	});
});

describe("e-mailed links and the log", () => {
	it("never log the address asked for nor a token", async () => {
		const hub = await hubWith({ email: true });
		await forgot(hub, ADMIN.email);
		await forgot(hub, "nobody@example.com");
		await askLink(hub, ADMIN.email);
		const token = await sentToken(hub, "sign-in/link");
		await verify(hub, token);
		await reset(hub, "not-a-token");

		const logged = JSON.stringify(hub.logs);
		expect(logged).not.toContain(ADMIN.email);
		expect(logged).not.toContain("nobody@example.com");
		expect(logged).not.toContain(token);
	});
});
