import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthEndpoint, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { generateRandomString } from "better-auth/crypto";
import { magicLink } from "better-auth/plugins/magic-link";
import { twoFactor as twoFactorPlugin } from "better-auth/plugins/two-factor";
import type { LinkKind } from "../../shared/email-links.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../shared/passwords.js";
import type { Config } from "../config.js";
import { deriveKey } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { account, session, twoFactor, user, verification } from "../db/schema/index.js";
import type { Log } from "../log.js";
import { readSecuritySettings } from "../settings.js";
import { recoveryCodes, twoFactorSealer } from "./two-factor.js";

const DAY_SECONDS = 24 * 60 * 60;

// Better Auth's name for the signed cookie of a sign-in waiting for its code.
const CHALLENGE_COOKIE = "two_factor";

/** The secret Better Auth signs cookies and encrypts the TOTP secrets with: derived from `FIXTHISPLZ_SECRET`. */
export function authSecret(secret: Buffer): string {
	return deriveKey(secret, "sessions").toString("base64");
}

/**
 * What the hub adds to Better Auth's two-factor (spec §6.2): its plugin only guards its own sign-in paths, so the
 * session a sign-in link opens for an account with two-factor becomes the same challenge (deleted, a signed
 * `two_factor` cookie for the lifetime of the moment, answered `{ twoFactorRedirect: true }`), as the plugin does; and
 * `twoFactorChallenge`, server-only, answers whose challenge a request's cookie is (null without a live one) and
 * starts the challenge's own count of codes again, so only the account's lockout limits the codes.
 */
function hubTwoFactor(challengeSeconds: () => number) {
	return {
		id: "hub-two-factor",
		endpoints: {
			twoFactorChallenge: createAuthEndpoint.serverOnly({ method: "POST" }, async (ctx) => {
				const cookie = ctx.context.createAuthCookie(CHALLENGE_COOKIE);
				const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
				const { internalAdapter } = ctx.context;
				const record = identifier ? await internalAdapter.findVerificationValue(identifier) : null;
				if (!identifier || !record || record.expiresAt <= new Date()) return { userId: null };
				// The plugin allows five codes a challenge, then asks for the password again; the account's lockout
				// (Settings → Security) is the hub's only limit, so the challenge's count starts again on each attempt.
				const attempts = `2fa-attempts-${identifier}`;
				await internalAdapter.consumeVerificationValue(attempts);
				await internalAdapter.createVerificationValue({
					value: "0",
					identifier: attempts,
					expiresAt: record.expiresAt,
				});
				return { userId: record.value };
			}),
		},
		hooks: {
			after: [
				{
					matcher: (context) => context.path === "/magic-link/verify",
					handler: createAuthMiddleware(async (ctx) => {
						const opened = ctx.context.newSession;
						if (!opened || !(opened.user as { twoFactorEnabled?: boolean }).twoFactorEnabled) return;
						deleteSessionCookie(ctx, true);
						await ctx.context.internalAdapter.deleteSession(opened.session.token);
						ctx.context.setNewSession(null);
						const maxAge = challengeSeconds();
						const cookie = ctx.context.createAuthCookie(CHALLENGE_COOKIE, { maxAge });
						const identifier = `2fa-${generateRandomString(20)}`;
						const expiresAt = new Date(Date.now() + maxAge * 1000);
						const { internalAdapter } = ctx.context;
						await internalAdapter.createVerificationValue({ value: opened.user.id, identifier, expiresAt });
						await internalAdapter.createVerificationValue({
							value: "0",
							identifier: `2fa-attempts-${identifier}`,
							expiresAt,
						});
						await ctx.setSignedCookie(cookie.name, identifier, ctx.context.secret, cookie.attributes);
						return ctx.json({ twoFactorRedirect: true });
					}),
				},
			],
		},
	} satisfies BetterAuthPlugin;
}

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
 *
 * Two-factor is Better Auth's plugin (spec §6.2): TOTP confirmed by a first code, no code by e-mail, no trusted
 * device. Its numbers are Settings → Security's, read on every use: the plugin reads the challenge lifetime and the
 * lockout from its options at each attempt (getters below) and makes recovery codes with `customBackupCodesGenerate`
 * (its `amount` is read once, at start); the codes are sealed by the hub (`twoFactorSealer()`). Pinned by the tests,
 * since the version is.
 */
export function createAuth(db: HubDatabase, config: Config, log: Log, sendLink: SendLink) {
	const sealer = twoFactorSealer(config);
	const challengeSeconds = () => readSecuritySettings(db).twoFactorChallengeMinutes * 60;
	return betterAuth({
		appName: "FixThisPlz",
		baseURL: config.url,
		secret: authSecret(config.secret),
		database: drizzleAdapter(db, { provider: "sqlite", schema: { user, session, account, verification, twoFactor } }),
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
			twoFactorPlugin({
				backupCodeOptions: {
					storeBackupCodes: {
						encrypt: async (codes) => sealer.seal(codes),
						decrypt: async (sealed) => sealer.open(sealed),
					},
					customBackupCodesGenerate: () => recoveryCodes(readSecuritySettings(db).recoveryCodeCount),
				},
				get twoFactorCookieMaxAge() {
					return challengeSeconds();
				},
				get accountLockout() {
					const { twoFactorMaxFailedCodes, twoFactorLockoutMinutes } = readSecuritySettings(db);
					return {
						enabled: true,
						maxFailedAttempts: twoFactorMaxFailedCodes,
						durationSeconds: twoFactorLockoutMinutes * 60,
					};
				},
			}),
			hubTwoFactor(challengeSeconds),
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
