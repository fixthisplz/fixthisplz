import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins/magic-link";
import type { LinkKind } from "../../shared/email-links.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../shared/passwords.js";
import type { Config } from "../config.js";
import { deriveKey } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { account, session, user, verification } from "../db/schema/index.js";
import type { Log } from "../log.js";

const DAY_SECONDS = 24 * 60 * 60;

/** Told of each e-mailed link Better Auth issues, to queue its e-mail; never log the address or the token. */
export type SendLink = (kind: LinkKind, email: string, token: string) => void;

/**
 * The Better Auth instance (spec §6.2): e-mail and password hashed with scrypt, no public sign-up, 7-day sessions
 * renewed once a day of use, in a cookie that is HttpOnly, SameSite=Lax and Secure when `FIXTHISPLZ_URL` is https.
 * Its HTTP handler is not mounted: the hub's routes call `auth.api` so every path keeps our checks (lockout, Origin, CSRF).
 *
 * The password reset and the sign-in link (magic-link plugin, no sign-up) hand their token to `sendLink`. Both are
 * issued for 24 hours, the longest lifetime an admin can set: Better Auth fixes its lifetimes when it is built, so the
 * routes enforce the setting of the moment themselves (`freshLink()`). Every verification identifier is stored hashed.
 */
export function createAuth(db: HubDatabase, config: Config, log: Log, sendLink: SendLink) {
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
			resetPasswordTokenExpiresIn: DAY_SECONDS,
			revokeSessionsOnPasswordReset: true,
			sendResetPassword: async ({ user, token }) => sendLink("passwordReset", user.email, token),
		},
		verification: { storeIdentifier: "hashed" },
		plugins: [
			magicLink({
				disableSignUp: true,
				expiresIn: DAY_SECONDS,
				sendMagicLink: async ({ email, token }) => sendLink("signInLink", email, token),
			}),
		],
		user: {
			additionalFields: {
				role: { type: "string", input: false },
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
