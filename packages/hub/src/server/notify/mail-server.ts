import { eq, sql } from "drizzle-orm";
import type { EmailSecurity, EmailStatus, MailServerInput } from "../../shared/settings.js";
import type { Config } from "../config.js";
import { keyring, type Sealer, type Secrets } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { settings } from "../db/schema/index.js";

/** The mail server of Settings → E-mail as stored, its password sealed (`mailServerSealer()`). */
export interface StoredMailServer {
	host: string;
	port: number;
	security: EmailSecurity;
	user: string | null;
	passwordSealed: string | null;
	from: string;
}

const KEY = "email.server";

/** The sealer of the stored mail server's password. */
export function mailServerSealer(secrets: Secrets): Sealer {
	return keyring(secrets, "smtp password");
}

/** The mail server an admin saved, if any. */
export function readMailServer(db: HubDatabase): StoredMailServer | undefined {
	const row = db.select({ value: settings.value }).from(settings).where(eq(settings.key, KEY)).get();
	return row?.value as StoredMailServer | undefined;
}

/**
 * Stores the mail server sent (already validated), sealing its password. Without `password`, the stored one stays
 * while the host, port, security and user do; once one of them changes, `"password needed"` and nothing stored, so a
 * password never shown again cannot be sent to another server. Without a user, no password is kept.
 */
export function saveMailServer(
	db: HubDatabase,
	seal: Sealer,
	input: MailServerInput,
): StoredMailServer | "password needed" {
	const { password, ...server } = input;
	let passwordSealed: string | null = password ? seal.seal(password) : null;
	if (password === undefined && server.user !== null) {
		const kept = readMailServer(db);
		if (kept?.passwordSealed) {
			if (!sameServer(kept, server)) return "password needed";
			passwordSealed = kept.passwordSealed;
		}
	}
	const stored: StoredMailServer = { ...server, passwordSealed };
	writeMailServer(db, stored);
	return stored;
}

/** Stores the mail server as given, its password already sealed (the reseal and the forget mode of `security.ts`). */
export function writeMailServer(db: Pick<HubDatabase, "insert">, stored: StoredMailServer): void {
	const value = sql`${JSON.stringify(stored)}`;
	db.insert(settings).values({ key: KEY, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
}

function sameServer(a: Omit<StoredMailServer, "passwordSealed" | "from">, b: typeof a): boolean {
	return a.host === b.host && a.port === b.port && a.security === b.security && a.user === b.user;
}

/** Forgets the stored mail server: e-mail is off unless `SMTP_URL` is set. */
export function removeMailServer(db: HubDatabase): void {
	db.delete(settings).where(eq(settings.key, KEY)).run();
}

/** Where e-mail comes from now and that server, never a password (spec §10.1): `SMTP_URL` wins over Settings. */
export function describeEmailStatus(db: HubDatabase, config: Config): EmailStatus {
	if (config.smtpUrl) {
		const url = new URL(config.smtpUrl);
		const tls = url.protocol === "smtps:";
		const server = {
			host: url.hostname,
			port: url.port ? Number(url.port) : tls ? 465 : 587,
			security: tls ? ("tls" as const) : ("starttls" as const),
			user: null,
			from: config.smtpFrom,
			hasPassword: url.password !== "",
		};
		return { enabled: true, source: "environment", server };
	}
	const stored = readMailServer(db);
	if (!stored) return { enabled: false, source: "none", server: null };
	const { passwordSealed, ...server } = stored;
	return { enabled: true, source: "settings", server: { ...server, hasPassword: passwordSealed !== null } };
}
