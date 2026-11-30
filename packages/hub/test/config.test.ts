import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/server/config.js";
import { tempDataDir } from "./helpers.js";

const secret = randomBytes(32).toString("base64");
const required = { FIXTHISPLZ_SECRET: secret, FIXTHISPLZ_URL: "https://bugs.example.com" };

function errorOf(env: Record<string, string>): ConfigError {
	try {
		loadConfig(env);
	} catch (error) {
		if (error instanceof ConfigError) return error;
		throw error;
	}
	throw new Error("loadConfig did not throw");
}

describe("loadConfig", () => {
	it("applies the defaults of spec §4 when only the required variables are set", () => {
		const config = loadConfig(required);

		expect(config).toEqual({
			secret: Buffer.from(secret, "base64"),
			url: "https://bugs.example.com",
			dataDir: "/data",
			port: 3000,
			smtpUrl: undefined,
			smtpFrom: "FixThisPlz <no-reply@bugs.example.com>",
			trustProxy: false,
			allowLocalWebhooks: false,
			previousSecret: undefined,
			forgetSealedData: false,
			resetTwoFactor: undefined,
		});
	});

	it("reads every variable when they are all set", () => {
		const config = loadConfig({
			...required,
			FIXTHISPLZ_URL: "https://example.com/bugs/",
			FIXTHISPLZ_DATA_DIR: "/srv/fixthisplz",
			PORT: "8080",
			SMTP_URL: "smtps://user:pass@mail.example.com:465",
			SMTP_FROM: "Bugs <bugs@example.com>",
			FIXTHISPLZ_TRUST_PROXY: "true",
			FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS: "true",
			FIXTHISPLZ_RESET_TWO_FACTOR: "Ada@Example.com",
		});

		expect(config).toMatchObject({
			resetTwoFactor: "ada@example.com",
			url: "https://example.com/bugs",
			dataDir: "/srv/fixthisplz",
			port: 8080,
			smtpUrl: "smtps://user:pass@mail.example.com:465",
			smtpFrom: "Bugs <bugs@example.com>",
			trustProxy: true,
			allowLocalWebhooks: true,
		});
	});

	it("treats empty variables as unset", () => {
		const config = loadConfig({ ...required, SMTP_URL: "", PORT: "", FIXTHISPLZ_TRUST_PROXY: "" });

		expect(config).toMatchObject({ smtpUrl: undefined, port: 3000, trustProxy: false });
	});

	it("requires the secret and the public URL", () => {
		const error = errorOf({});

		expect(error.message).toContain("FIXTHISPLZ_SECRET");
		expect(error.message).toContain("FIXTHISPLZ_URL");
	});

	it.each([
		["shorter than 32 bytes", randomBytes(31).toString("base64")],
		["not base64", `${"x".repeat(43)}!`],
	])("refuses a secret %s without echoing it", (_case, value) => {
		const error = errorOf({ ...required, FIXTHISPLZ_SECRET: value });

		expect(error.message).toContain("FIXTHISPLZ_SECRET");
		expect(error.message).toContain("openssl rand -base64 32");
		expect(error.message).not.toContain(value);
	});

	it("refuses an SMTP URL without echoing its password", () => {
		const error = errorOf({ ...required, SMTP_URL: "http://user:hunter2-secret@mail.example.com" });

		expect(error.message).toContain("SMTP_URL");
		expect(error.message).not.toContain("hunter2-secret");
	});

	it.each([
		["FIXTHISPLZ_URL", "bugs.example.com"],
		["FIXTHISPLZ_URL", "ftp://bugs.example.com"],
		["FIXTHISPLZ_URL", "https://bugs.example.com/?a=1"],
		["PORT", "http"],
		["PORT", "70000"],
		["FIXTHISPLZ_TRUST_PROXY", "maybe"],
		["FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS", "yes please"],
	])("refuses %s=%s", (name, value) => {
		const error = errorOf({ ...required, [name]: value });

		expect(error.message).toContain(name);
	});

	it("lists every problem at once", () => {
		const error = errorOf({ FIXTHISPLZ_URL: "nope", PORT: "0" });

		expect(error.message.split("\n").filter((line) => line.startsWith("  - "))).toHaveLength(3);
	});

	it("reads the previous secret of a rotation and the forget mode", () => {
		const previous = randomBytes(32).toString("base64");
		const config = loadConfig({
			...required,
			FIXTHISPLZ_SECRET_PREVIOUS: previous,
			FIXTHISPLZ_FORGET_SEALED_DATA: "true",
		});

		expect(config.previousSecret).toEqual(Buffer.from(previous, "base64"));
		expect(config.forgetSealedData).toBe(true);
	});

	it.each([
		["FIXTHISPLZ_SECRET_PREVIOUS", randomBytes(31).toString("base64")],
		["FIXTHISPLZ_FORGET_SEALED_DATA", "maybe"],
	])("refuses %s without echoing it", (name, value) => {
		const error = errorOf({ ...required, [name]: value });

		expect(error.message).toContain(name);
		expect(error.message).not.toContain(value);
	});

	describe("FIXTHISPLZ_SECRET_FILE", () => {
		function secretFile(content: string): string {
			const file = join(tempDataDir(), "secret");
			writeFileSync(file, content);
			return file;
		}

		it("reads the secret from the file, surrounding white space ignored", () => {
			const config = loadConfig({
				FIXTHISPLZ_URL: required.FIXTHISPLZ_URL,
				FIXTHISPLZ_SECRET_FILE: secretFile(`\n ${secret}\n`),
			});

			expect(config.secret).toEqual(Buffer.from(secret, "base64"));
		});

		it("refuses the file and the variable together", () => {
			const error = errorOf({ ...required, FIXTHISPLZ_SECRET_FILE: secretFile(secret) });

			expect(error.message).toContain("FIXTHISPLZ_SECRET_FILE");
			expect(error.message).not.toContain(secret);
		});

		it("names the file variable, never the path's content, when it cannot be read", () => {
			const folder = join(tempDataDir(), "a-folder");
			mkdirSync(folder);
			for (const path of [join(tempDataDir(), "missing"), folder]) {
				const error = errorOf({ FIXTHISPLZ_URL: required.FIXTHISPLZ_URL, FIXTHISPLZ_SECRET_FILE: path });

				expect(error.message).toContain("FIXTHISPLZ_SECRET_FILE cannot be read");
				expect(error.message).not.toContain(path);
			}
		});

		it("refuses a short secret in the file under the file's name, without echoing it", () => {
			const short = randomBytes(31).toString("base64");
			const error = errorOf({ FIXTHISPLZ_URL: required.FIXTHISPLZ_URL, FIXTHISPLZ_SECRET_FILE: secretFile(short) });

			expect(error.message).toContain("FIXTHISPLZ_SECRET_FILE must decode to at least 32 bytes");
			expect(error.message).not.toContain(short);
		});
	});
});
