import { z } from "zod";

/** The hub's settings, read from the environment once at start-up (spec §4). */
export interface Config {
	/** Decoded `FIXTHISPLZ_SECRET`, at least 32 bytes: the key material sessions and e-mail encryption derive from. */
	secret: Buffer;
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

// Every message is fixed: none repeats the value, since the secret and the SMTP password must not reach the logs.
const environment = z.object({
	FIXTHISPLZ_SECRET: optional(
		z
			.base64({ error: required("must be base64") })
			.transform((value) => Buffer.from(value, "base64"))
			.refine((secret) => secret.length >= MIN_SECRET_BYTES, {
				error: `must decode to at least ${MIN_SECRET_BYTES} bytes`,
			}),
	),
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
});

const hints: Partial<Record<keyof z.input<typeof environment>, string>> = {
	FIXTHISPLZ_SECRET: "generate one with: openssl rand -base64 32",
};

/** Validates the environment variables of spec §4; throws a `ConfigError` listing every problem. */
export function loadConfig(env: Record<string, string | undefined>): Config {
	const result = environment.safeParse(env);
	if (!result.success) {
		const lines = result.error.issues.map((issue) => {
			const name = String(issue.path[0]) as keyof typeof hints;
			const hint = hints[name];
			return `  - ${name} ${issue.message}${hint ? ` (${hint})` : ""}`;
		});
		throw new ConfigError(["Invalid configuration:", ...lines].join("\n"));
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
	};
}
