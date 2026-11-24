import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../shared/passwords.js";
import type { Config } from "../config.js";
import { deriveKey } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { account, session, user, verification } from "../db/schema/index.js";
import type { Log } from "../log.js";

const DAY_SECONDS = 24 * 60 * 60;

/**
 * The Better Auth instance (spec §6.2): e-mail and password hashed with scrypt, no public sign-up, 7-day sessions
 * renewed once a day of use, in a cookie that is HttpOnly, SameSite=Lax and Secure when `FIXTHISPLZ_URL` is https.
 * Its HTTP handler is not mounted: the hub's routes call `auth.api` so every path keeps our checks (lockout, Origin, CSRF).
 */
export function createAuth(db: HubDatabase, config: Config, log: Log) {
	return betterAuth({
		appName: "FixThisPlz",
		baseURL: config.url,
		secret: deriveKey(config.secret, "sessions").toString("base64"),
		database: drizzleAdapter(db, { provider: "sqlite", schema: { user, session, account, verification } }),
		emailAndPassword: {
			enabled: true,
			// Accounts come from the first-run setup and from invitations only (spec §6.1).
			disableSignUp: true,
			minPasswordLength: MIN_PASSWORD_LENGTH,
			maxPasswordLength: MAX_PASSWORD_LENGTH,
		},
		user: {
			additionalFields: {
				role: { type: "string", input: false },
				disabledAt: { type: "date", required: false, input: false },
			},
		},
		session: { expiresIn: 7 * DAY_SECONDS, updateAge: DAY_SECONDS },
		// The sign-in lockout (lockout.ts) replaces Better Auth's limiter, which would key on forgeable headers.
		rateLimit: { enabled: false },
		advanced: {
			cookiePrefix: "fixthisplz",
			// No address is stored (spec §11); Better Auth would write it on every session.
			ipAddress: { disableIpTracking: true },
			// Set explicitly: Better Auth turns its origin check off under NODE_ENV=test, and the tests must see production.
			disableOriginCheck: false,
		},
		logger: { level: "warn", log: (level, message) => log({ level: level === "error" ? "error" : "warn", message }) },
	});
}

/** The hub's Better Auth instance. */
export type HubAuth = ReturnType<typeof createAuth>;
