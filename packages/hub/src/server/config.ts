import { readFileSync } from "node:fs";
import { z } from "zod";

/** The hub's settings, read from the environment once at start-up (spec §4). */
export interface Config {
	/** Decoded `FIXTHISPLZ_SECRET` (or the content of `FIXTHISPLZ_SECRET_FILE`), at least 32 bytes: the key material sessions and everything sealed derive from. */
	secret: Buffer;
	/** Decoded `FIXTHISPLZ_SECRET_PREVIOUS`: the secret being replaced during a rotation (spec §11.1). */
	previousSecret: Buffer | undefined;
	/** `FIXTHISPLZ_FORGET_SEALED_DATA`: on a mismatch, forget what the lost secret sealed (spec §11.1). */
	forgetSealedData: boolean;
	/** Public base URL of the hub, without a trailing slash. */
	url: string;
	dataDir: string;
	port: number;
	/** `smtp://` or `smtps://` URL; e-mails are off without it. */
	smtpUrl: string | undefined;
	smtpFrom: string;
	/** Read the client address from `X-Forwarded-For`. */
	trustProxy: boolean;
	/** Accept webhook URLs on `http` and on private or loopback addresses (development, end-to-end receivers). */
	allowLocalWebhooks: boolean;
	/** `FIXTHISPLZ_RESET_TWO_FACTOR`: the e-mail of an account whose two-factor is turned off at start (spec §4). */
	resetTwoFactor: string | undefined;
}

/** Thrown by `loadConfig()` with one line per invalid variable; never contains a variable's value. */
export class ConfigError extends Error {
	override name = "ConfigError";
}

const MIN_SECRET_BYTES = 32;

// Docker's `-e NAME=` sets an empty string: it means unset, as for the defaults below.
const optional = <T extends z.ZodType>(schema: T) =>
	z.preprocess((value) => (value === "" ? undefined : value), schema);

const required = (message: string) => (issue: { input?: unknown }) =>
	issue.input === undefined ? "is required" : message;

const secretSchema = z
	.base64({ error: required("must be base64") })
	.transform((value) => Buffer.from(value, "base64"))
	.refine((secret) => secret.length >= MIN_SECRET_BYTES, {
		error: `must decode to at least ${MIN_SECRET_BYTES} bytes`,
	});

// Every message is fixed: none repeats the value, since the secret and the SMTP password must not reach the logs.
const environment = z.object({
	FIXTHISPLZ_SECRET: optional(secretSchema),
	FIXTHISPLZ_SECRET_PREVIOUS: optional(secretSchema.optional()),
	FIXTHISPLZ_FORGET_SEALED_DATA: optional(z.stringbool({ error: "must be true or false" }).default(false)),
	FIXTHISPLZ_URL: optional(
		z
			.url({ protocol: /^https?$/, error: required("must be an http or https URL, such as https://bugs.example.com") })
			.refine((value) => !/[?#]/.test(value), { error: "must not have a query or a fragment" })
			.transform((value) => new URL(value).href.replace(/\/$/, "")),
	),
	FIXTHISPLZ_DATA_DIR: optional(z.string().default("/data")),
	PORT: optional(
		z.coerce
			.number({ error: "must be a port number" })
			.int({ error: "must be a port number" })
			.min(1, { error: "must be between 1 and 65535" })
			.max(65535, { error: "must be between 1 and 65535" })
			.default(3000),
	),
	SMTP_URL: optional(z.url({ protocol: /^smtps?$/, error: "must be an smtp:// or smtps:// URL" }).optional()),
	SMTP_FROM: optional(z.string().optional()),
	FIXTHISPLZ_TRUST_PROXY: optional(z.stringbool({ error: "must be true or false" }).default(false)),
	FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS: optional(z.stringbool({ error: "must be true or false" }).default(false)),
	FIXTHISPLZ_RESET_TWO_FACTOR: optional(z.email({ error: "must be an e-mail" }).toLowerCase().optional()),
});

const SECRET_HINT = "generate one with: openssl rand -base64 32";
const hints: Partial<Record<string, string>> = {
	FIXTHISPLZ_SECRET: SECRET_HINT,
	FIXTHISPLZ_SECRET_FILE: SECRET_HINT,
	FIXTHISPLZ_SECRET_PREVIOUS: SECRET_HINT,
};

// `FIXTHISPLZ_SECRET_FILE` (Docker and Compose secrets) stands for `FIXTHISPLZ_SECRET`, surrounding white space ignored.
function secretFromFile(env: Record<string, string | undefined>): { env: typeof env; problem?: string } {
	const file = env.FIXTHISPLZ_SECRET_FILE;
	if (!file) return { env };
	if (env.FIXTHISPLZ_SECRET)
		return { env, problem: "FIXTHISPLZ_SECRET_FILE and FIXTHISPLZ_SECRET: give one, not both" };
	try {
		return { env: { ...env, FIXTHISPLZ_SECRET: readFileSync(file, "utf8").trim() } };
	} catch {
		return { env, problem: "FIXTHISPLZ_SECRET_FILE cannot be read" };
	}
}

/** Validates the environment variables of spec §4; throws a `ConfigError` listing every problem. */
export function loadConfig(given: Record<string, string | undefined>): Config {
	const { env, problem } = secretFromFile(given);
	const result = environment.safeParse(env);
	if (!result.success || problem) {
		// With a problem of the file, the secret's own issue would only repeat it.
		const issues = (result.success ? [] : result.error.issues).filter(
			(issue) => !(problem && issue.path[0] === "FIXTHISPLZ_SECRET"),
		);
		const lines = issues.map((issue) => {
			let name = String(issue.path[0]);
			// A secret read from the file is named after the file's variable, which is the one to fix.
			if (name === "FIXTHISPLZ_SECRET" && env.FIXTHISPLZ_SECRET_FILE) name = "FIXTHISPLZ_SECRET_FILE";
			const hint = hints[name];
			return `  - ${name} ${issue.message}${hint ? ` (${hint})` : ""}`;
		});
		throw new ConfigError(["Invalid configuration:", ...(problem ? [`  - ${problem}`] : []), ...lines].join("\n"));
	}

	const vars = result.data;
	return {
		secret: vars.FIXTHISPLZ_SECRET,
		url: vars.FIXTHISPLZ_URL,
		dataDir: vars.FIXTHISPLZ_DATA_DIR,
		port: vars.PORT,
		smtpUrl: vars.SMTP_URL,
		smtpFrom: vars.SMTP_FROM ?? `FixThisPlz <no-reply@${new URL(vars.FIXTHISPLZ_URL).hostname}>`,
		trustProxy: vars.FIXTHISPLZ_TRUST_PROXY,
		allowLocalWebhooks: vars.FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS,
		previousSecret: vars.FIXTHISPLZ_SECRET_PREVIOUS,
		forgetSealedData: vars.FIXTHISPLZ_FORGET_SEALED_DATA,
		resetTwoFactor: vars.FIXTHISPLZ_RESET_TWO_FACTOR,
	};
}
