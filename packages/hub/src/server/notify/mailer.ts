import { createTransport } from "nodemailer";
import type { Config } from "../config.js";
import type { HubDatabase } from "../db/database.js";
import type { Log } from "../log.js";
import type { EmailContent } from "./email-templates.js";
import { mailServerSealer, readMailServer, type StoredMailServer } from "./mail-server.js";

/** An e-mail with its recipient. */
export interface OutgoingEmail extends EmailContent {
	to: string;
}

/** Sends e-mails; throws a `MailError` when the e-mail could not be handed to the server. */
export interface Mailer {
	send(email: OutgoingEmail): Promise<void>;
}

/**
 * Why an e-mail was not sent, as a fixed text safe to store and log (`SMTP 550`, never the server's answer, which may
 * name the recipient); `permanent` when sending it again would be refused again (SMTP 5xx, spec §10.3).
 */
export class MailError extends Error {
	override name = "MailError";
	constructor(
		readonly detail: string,
		readonly permanent: boolean,
	) {
		super(detail);
	}
}

// Nodemailer's codes for a connection that failed or ended before the server answered the e-mail.
const CONNECTION_CODES = new Set(["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ETLS", "EPROXY"]);

/** Classifies what Nodemailer threw: an SMTP answer code, a connection problem, or anything else (retried). */
export function mailErrorOf(error: unknown): MailError {
	const { code, responseCode } = error as { code?: unknown; responseCode?: unknown };
	if (typeof responseCode === "number") return new MailError(`SMTP ${responseCode}`, responseCode >= 500);
	if (typeof code === "string" && CONNECTION_CODES.has(code)) {
		return new MailError(`SMTP connection failed (${code})`, false);
	}
	return new MailError("SMTP error", false);
}

// Below the queue's lease (2 minutes), so a job never outlives it while waiting on a server.
const SMTP_TIMEOUT_MS = 30_000;

/** What Nodemailer connects with: `SMTP_URL` as given, or the options of the stored mail server. */
export type TransportOptions = { url: string } | ReturnType<typeof transportOptions>;

/**
 * Nodemailer's options for a mail server of Settings → E-mail: TLS from the start, STARTTLS required, or neither
 * (`ignoreTLS`, so the password never travels in a half-encrypted session); signed in only with a user.
 */
export function transportOptions(
	server: Pick<StoredMailServer, "host" | "port" | "security" | "user">,
	password: string | null,
) {
	const { host, port, security, user } = server;
	return {
		host,
		port,
		secure: security === "tls",
		requireTLS: security === "starttls",
		ignoreTLS: security === "none",
		...(user ? { auth: { user, pass: password ?? "" } } : {}),
	};
}

/** A mailer whose connections can be closed once it is replaced. */
export interface ClosableMailer extends Mailer {
	close(): void;
}

/**
 * A mailer sending through Nodemailer with `options`, from `from`. Checks the server once and logs `smtp ready`, or
 * `smtp unreachable` as a warning; the options, which hold the password, are never logged.
 */
export function smtpMailer(options: TransportOptions, from: string, log: Log): ClosableMailer {
	const transport = createTransport({
		...options,
		connectionTimeout: SMTP_TIMEOUT_MS,
		greetingTimeout: SMTP_TIMEOUT_MS,
		socketTimeout: SMTP_TIMEOUT_MS,
	});
	transport.verify().then(
		() => log({ level: "info", message: "smtp ready" }),
		(error: unknown) => log({ level: "warn", message: "smtp unreachable", error: mailErrorOf(error).detail }),
	);
	return {
		async send({ to, subject, text, html, headers }) {
			try {
				await transport.sendMail({ from, to, subject, text, html, headers });
			} catch (error) {
				throw mailErrorOf(error);
			}
		},
		close: () => transport.close(),
	};
}

/** The hub's mailer as things stand now: asked for at the moment an e-mail is queued, sent or tested. */
export interface Mailers {
	/** The mailer of `SMTP_URL`, else of the mail server stored in Settings → E-mail, else undefined (e-mail off). */
	current(): Mailer | undefined;
}

/**
 * The hub's `Mailers` (spec §10.1): `SMTP_URL` when set, built once; otherwise the stored mail server's, rebuilt
 * (the old one closed) the first time it is asked for after the server changed, so a save applies without a restart.
 * `build` makes a mailer (`smtpMailer()`; the tests give their own).
 */
export function createMailers({
	db,
	config,
	log,
	build = smtpMailer,
}: {
	db: HubDatabase;
	config: Config;
	log: Log;
	build?: (options: TransportOptions, from: string, log: Log) => ClosableMailer;
}): Mailers {
	const { smtpUrl } = config;
	if (smtpUrl) {
		let fromEnvironment: ClosableMailer | undefined;
		return { current: () => (fromEnvironment ??= build({ url: smtpUrl }, config.smtpFrom, log)) };
	}
	const seal = mailServerSealer(config.secret);
	let built: { server: string; mailer: ClosableMailer } | undefined;
	return {
		current() {
			const stored = readMailServer(db);
			const server = JSON.stringify(stored ?? null);
			if (built?.server === server) return built.mailer;
			built?.mailer.close();
			built = undefined;
			if (!stored) return undefined;
			const password = stored.passwordSealed && seal.open(stored.passwordSealed);
			built = { server, mailer: build(transportOptions(stored, password), stored.from, log) };
			return built.mailer;
		},
	};
}
