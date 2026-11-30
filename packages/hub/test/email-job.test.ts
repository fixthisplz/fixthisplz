import { describe, expect, it } from "vitest";
import { jobs } from "../src/server/db/schema/index.js";
import { MailError } from "../src/server/notify/mailer.js";
import { changeDeliverySettings, changeGeneralSettings } from "../src/server/settings.js";
import { ADMIN, call, HUB_URL, runJobs, signedIn, testApp } from "./helpers.js";

const MINUTE = 60_000;

/** A test hub with its admin signed in. */
async function hubWith(options: { email?: boolean } = {}) {
	const hub = testApp(options);
	return { ...hub, session: await signedIn(hub.app) };
}

type Hub = Awaited<ReturnType<typeof hubWith>>;

async function invite(hub: Hub, email = "nora@example.com") {
	const response = await call(hub.app, "POST", "/api/v1/invitations", {
		session: hub.session,
		body: { email, role: "admin" },
	});
	expect(response.status).toBe(201);
	return (await response.json()) as { invitation: { id: number }; link: string; emailed: boolean };
}

const emailJobs = (hub: Hub) =>
	hub.db
		.select()
		.from(jobs)
		.all()
		.filter((job) => job.kind === "email.send");

describe("invitation e-mails", () => {
	it("e-mails the invitation once queued and run, with the hub name and the link", async () => {
		const hub = await hubWith({ email: true });
		changeGeneralSettings(hub.db, { hubName: "Acme bugs" });

		const { link, emailed } = await invite(hub);
		expect(emailed).toBe(true);
		expect(hub.mailer.sent).toEqual([]);
		await runJobs(hub);

		expect(hub.mailer.sent).toHaveLength(1);
		const [email] = hub.mailer.sent;
		expect(email).toMatchObject({
			to: "nora@example.com",
			subject: `[Acme bugs] ${ADMIN.name} invited you to join the team`,
		});
		expect(email?.text).toContain(link);
	});

	it("seals the token while pending and keeps no secret once done", async () => {
		const hub = await hubWith({ email: true });
		const { link } = await invite(hub);
		const token = link.split("/").at(-1) ?? "";

		const [pending] = emailJobs(hub);
		expect(JSON.stringify(pending?.payload)).not.toContain(token);
		expect(pending?.payload).toMatchObject({ template: "invitation", sealedToken: expect.stringMatching(/^v1\./) });

		await runJobs(hub);
		const [done] = emailJobs(hub);
		expect(done?.doneAt).not.toBeNull();
		expect(done?.payload).toEqual({ template: "invitation", invitationId: expect.any(Number) });
	});

	it("fails a queued e-mail once the mail server is removed, and e-mails again once one is saved", async () => {
		const hub = await hubWith();
		const server = { host: "smtp.example.com", port: 587, security: "starttls", user: null, from: "bugs@example.com" };
		await call(hub.app, "PUT", "/api/v1/settings/email", { session: hub.session, body: server });
		expect((await invite(hub)).emailed).toBe(true);
		await call(hub.app, "DELETE", "/api/v1/settings/email", { session: hub.session });

		await runJobs(hub);

		const [dead] = emailJobs(hub);
		expect(dead).toMatchObject({ failedAt: expect.any(Date), lastError: "E-mail is off" });
		expect(hub.mailer.sent).toEqual([]);

		await call(hub.app, "PUT", "/api/v1/settings/email", { session: hub.session, body: server });
		expect((await invite(hub, "mia@example.com")).emailed).toBe(true);
		await runJobs(hub);
		expect(hub.mailer.sent.map((email) => email.to)).toEqual(["mia@example.com"]);
		expect(hub.mailerBuilds).toHaveLength(2);
	});

	it("sends only the new link of a resent invitation", async () => {
		const hub = await hubWith({ email: true });
		const { invitation } = await invite(hub);
		const resent = await call(hub.app, "POST", `/api/v1/invitations/${invitation.id}/resend`, { session: hub.session });
		const { link, emailed } = (await resent.json()) as { link: string; emailed: boolean };
		expect(emailed).toBe(true);

		await runJobs(hub);

		expect(hub.mailer.sent.map((email) => email.text.includes(link))).toEqual([true]);
		expect(hub.logs).toContainEqual(expect.objectContaining({ message: "job skipped", reason: "Invitation resent" }));
	});

	it("skips an invitation cancelled before its e-mail left", async () => {
		const hub = await hubWith({ email: true });
		const { invitation } = await invite(hub);
		await call(hub.app, "DELETE", `/api/v1/invitations/${invitation.id}`, { session: hub.session });

		await runJobs(hub);

		expect(hub.mailer.sent).toEqual([]);
	});

	it("queues nothing without SMTP and answers emailed: false", async () => {
		const hub = await hubWith();

		const { emailed } = await invite(hub);

		expect(emailed).toBe(false);
		expect(emailJobs(hub)).toEqual([]);
	});
});

describe("the language of the e-mails", () => {
	it("writes an invitation in the hub's default language, with the date in it, in UTC", async () => {
		const hub = await hubWith({ email: true });
		changeGeneralSettings(hub.db, { defaultLanguage: "fr" });
		await call(hub.app, "PATCH", "/api/v1/me", { session: hub.session, body: { language: "en" } });

		await invite(hub);
		await runJobs(hub);

		const [email] = hub.mailer.sent;
		expect(email?.subject).toBe(`[FixThisPlz] ${ADMIN.name} vous invite à rejoindre l’équipe`);
		expect(email?.text).toMatch(/Le lien fonctionne jusqu’au \d{1,2} \p{L}+ \d{4} à \d{2}:\d{2} UTC/u);
	});

	// Three hubs, each signing in and changing a password (scrypt): longer than the default timeout on a loaded machine.
	it("writes a person's e-mail in their language, else in the hub's default", { timeout: 60_000 }, async () => {
		for (const [choice, hubDefault, subject] of [
			["fr", "en", "[FixThisPlz] Votre mot de passe a été modifié"],
			[null, "fr", "[FixThisPlz] Votre mot de passe a été modifié"],
			[null, "en", "[FixThisPlz] Your password was changed"],
		] as const) {
			const hub = await hubWith({ email: true });
			changeGeneralSettings(hub.db, { defaultLanguage: hubDefault });
			await call(hub.app, "PATCH", "/api/v1/me", { session: hub.session, body: { language: choice } });
			// The browser's language never decides an e-mail.
			const response = await call(hub.app, "POST", "/api/v1/me/password", {
				session: hub.session,
				headers: { "accept-language": "en" },
				body: { currentPassword: ADMIN.password, newPassword: "a brand new password" },
			});
			expect(response.status).toBe(200);

			await runJobs(hub);

			expect(hub.mailer.sent.map((email) => email.subject)).toEqual([subject]);
		}
	});
});

describe("password changed e-mails", () => {
	it("tells the account's owner after a change, and nothing without SMTP", async () => {
		for (const email of [true, false]) {
			const hub = await hubWith({ email });
			const response = await call(hub.app, "POST", "/api/v1/me/password", {
				session: hub.session,
				body: { currentPassword: ADMIN.password, newPassword: "a brand new password" },
			});
			expect(response.status).toBe(200);
			await runJobs(hub);
			expect(emailJobs(hub)).toHaveLength(email ? 1 : 0);
			if (email) {
				expect(hub.mailer.sent).toMatchObject([{ to: ADMIN.email, subject: "[FixThisPlz] Your password was changed" }]);
				expect(hub.mailer.sent[0]?.text).toContain(`${HUB_URL}/sign-in`);
			}
		}
	});

	it("sends nothing after a refused change", async () => {
		const hub = await hubWith({ email: true });
		await call(hub.app, "POST", "/api/v1/me/password", {
			session: hub.session,
			body: { currentPassword: "not the password", newPassword: "a brand new password" },
		});
		expect(emailJobs(hub)).toEqual([]);
	});
});

describe("SMTP failures and pace", () => {
	it("retries an SMTP 4xx answer and gives up at once on a 5xx one", async () => {
		const hub = await hubWith({ email: true });
		hub.mailer.failures.push(new MailError("SMTP 451", false));
		await invite(hub);
		await runJobs(hub);
		expect(emailJobs(hub)[0]).toMatchObject({ attempts: 1, lastError: "SMTP 451", doneAt: null, failedAt: null });
		await runJobs(hub, { advanceMs: MINUTE * 2 });
		expect(hub.mailer.sent).toHaveLength(1);

		hub.mailer.failures.push(new MailError("SMTP 550", true));
		await invite(hub, "otto@example.com");
		await runJobs(hub);
		const dead = emailJobs(hub)[1];
		expect(dead).toMatchObject({ attempts: 1, lastError: "SMTP 550", failedAt: expect.any(Date) });
		// Dead, it keeps its sealed token, so Settings → Jobs can send it again.
		expect(dead?.payload).toMatchObject({ sealedToken: expect.stringMatching(/^v1\./) });
	});

	it("sends at most the e-mails per minute, the others waiting without using an attempt", async () => {
		const hub = await hubWith({ email: true });
		changeDeliverySettings(hub.db, { emailsPerMinute: 2 });
		for (const email of ["a@example.com", "b@example.com", "c@example.com"]) await invite(hub, email);

		await runJobs(hub);
		expect(hub.mailer.sent).toHaveLength(2);
		expect(emailJobs(hub)[2]).toMatchObject({ attempts: 0, doneAt: null });

		await runJobs(hub, { advanceMs: MINUTE + 1 });
		expect(hub.mailer.sent).toHaveLength(3);
		expect(emailJobs(hub)[2]).toMatchObject({ attempts: 1 });
	});

	it("applies a changed pace at the next run", async () => {
		const hub = await hubWith({ email: true });
		changeDeliverySettings(hub.db, { emailsPerMinute: 1 });
		for (const email of ["a@example.com", "b@example.com", "c@example.com"]) await invite(hub, email);
		await runJobs(hub);
		expect(hub.mailer.sent).toHaveLength(1);

		changeDeliverySettings(hub.db, { emailsPerMinute: 3 });
		await runJobs(hub);
		expect(hub.mailer.sent).toHaveLength(3);
	});
});
