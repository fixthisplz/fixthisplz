import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/server/config.js";
import { mailServerSealer, removeMailServer, saveMailServer } from "../src/server/notify/mail-server.js";
import { createMailers, MailError, mailErrorOf, transportOptions } from "../src/server/notify/mailer.js";
import { HUB_URL, testDatabase } from "./helpers.js";

const smtpError = (fields: { code?: string; responseCode?: number; message?: string }) =>
	Object.assign(new Error(fields.message ?? "Mail command failed: 550 <ada@example.com> unknown"), fields);

describe("mailErrorOf()", () => {
	it("makes an SMTP 5xx answer permanent and a 4xx one worth a retry, without the server's text", () => {
		expect(mailErrorOf(smtpError({ code: "EENVELOPE", responseCode: 550 }))).toEqual(new MailError("SMTP 550", true));
		expect(mailErrorOf(smtpError({ code: "EMESSAGE", responseCode: 451 }))).toEqual(new MailError("SMTP 451", false));
	});

	it("retries a connection problem, named by its code only", () => {
		const error = mailErrorOf(smtpError({ code: "ETIMEDOUT", message: "Timeout to smtp://user:pw@mail" }));
		expect(error).toEqual(new MailError("SMTP connection failed (ETIMEDOUT)", false));
		expect(error.message).not.toContain("pw");
	});

	it("retries anything else as an unexpected SMTP error", () => {
		expect(mailErrorOf(new Error("strange"))).toEqual(new MailError("SMTP error", false));
	});
});

describe("transportOptions()", () => {
	const server = { host: "smtp.example.com", port: 587, user: "hub" };

	it("asks for STARTTLS, TLS from the start, or neither", () => {
		expect(transportOptions({ ...server, security: "starttls" }, "pw")).toEqual({
			host: "smtp.example.com",
			port: 587,
			secure: false,
			requireTLS: true,
			ignoreTLS: false,
			auth: { user: "hub", pass: "pw" },
		});
		expect(transportOptions({ ...server, port: 465, security: "tls" }, "pw")).toMatchObject({
			secure: true,
			requireTLS: false,
			ignoreTLS: false,
		});
		expect(transportOptions({ ...server, port: 25, security: "none" }, null)).toMatchObject({
			secure: false,
			requireTLS: false,
			ignoreTLS: true,
		});
	});

	it("signs in only with a user", () => {
		expect(transportOptions({ ...server, user: null, security: "tls" }, null).auth).toBeUndefined();
		expect(transportOptions({ ...server, security: "tls" }, null).auth).toEqual({ user: "hub", pass: "" });
	});
});

describe("createMailers()", () => {
	const SERVER = {
		host: "smtp.example.com",
		port: 587,
		security: "starttls" as const,
		user: "hub",
		password: "pw",
		from: "bugs@example.com",
	};

	function mailersOn(env: Record<string, string> = {}) {
		const { db, dataDir } = testDatabase();
		const config = loadConfig({
			FIXTHISPLZ_SECRET: randomBytes(32).toString("base64"),
			FIXTHISPLZ_URL: HUB_URL,
			FIXTHISPLZ_DATA_DIR: dataDir,
			...env,
		});
		const built: { options: object; from: string; closed: boolean }[] = [];
		const build = (options: object, from: string) => {
			const entry = { options, from, closed: false };
			built.push(entry);
			return { send: async () => {}, close: () => (entry.closed = true) };
		};
		const mailers = createMailers({ db, config, log: () => {}, build });
		return { db, config, mailers, built, seal: mailServerSealer(config.secret) };
	}

	it("has no mailer without a mail server", () => {
		const { mailers, built } = mailersOn();
		expect(mailers.current()).toBeUndefined();
		expect(built).toEqual([]);
	});

	it("builds the stored server's mailer once, rebuilds it after a change, closing the old one", () => {
		const { db, mailers, built, seal } = mailersOn();
		saveMailServer(db, seal, SERVER);

		const first = mailers.current();
		expect(mailers.current()).toBe(first);
		expect(built).toHaveLength(1);
		expect(built[0]).toMatchObject({
			from: "bugs@example.com",
			options: { host: "smtp.example.com", auth: { pass: "pw" } },
		});

		saveMailServer(db, seal, { ...SERVER, port: 2525 });
		expect(mailers.current()).not.toBe(first);
		expect(built).toHaveLength(2);
		expect(built[0]?.closed).toBe(true);
		expect(built[1]?.options).toMatchObject({ port: 2525 });

		removeMailServer(db);
		expect(mailers.current()).toBeUndefined();
		expect(built[1]?.closed).toBe(true);
	});

	it("prefers SMTP_URL to a stored server", () => {
		const { db, mailers, built, seal } = mailersOn({
			SMTP_URL: "smtps://u:p@env.example.com",
			SMTP_FROM: "env@example.com",
		});
		saveMailServer(db, seal, SERVER);

		expect(mailers.current()).toBeDefined();
		expect(mailers.current()).toBe(mailers.current());
		expect(built).toEqual([
			{ options: { url: "smtps://u:p@env.example.com" }, from: "env@example.com", closed: false },
		]);
	});
});
