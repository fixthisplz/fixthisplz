import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { recordAudit } from "../audit.js";
import type { Config } from "../config.js";
import { keyring, type Sealer, type Secrets } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { session, twoFactor, user } from "../db/schema/index.js";
import { enqueue } from "../jobs/queue.js";
import type { Log } from "../log.js";
import { readSecuritySettings } from "../settings.js";
import { userIdByEmail } from "./accounts.js";

/** The sealer of the recovery codes (spec §11.1), a purpose of their own; the TOTP secret is Better Auth's. */
export function twoFactorSealer(secrets: Secrets): Sealer {
	return keyring(secrets, "two-factor recovery codes");
}

// Lower-case letters and digits without the look-alikes 0, o, 1, l and i: the codes are copied by hand.
const RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** A new set of recovery codes: `count` codes of two groups of five letters and digits (`abcde-23456`), no look-alikes. */
export function recoveryCodes(count: number): string[] {
	return Array.from({ length: count }, () => {
		const code = Array.from({ length: 10 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join("");
		return `${code.slice(0, 5)}-${code.slice(5)}`;
	});
}

/** Where a person's two-factor stands (spec §7.2 `GET /me/two-factor`): `recoveryCodesLeft` null while it is off. */
export interface TwoFactorState {
	enabled: boolean;
	required: boolean;
	recoveryCodesLeft: number | null;
}

/** The two-factor of a person, the recovery codes left counted by opening their sealed set. */
export function twoFactorState(db: HubDatabase, sealer: Sealer, userId: string): TwoFactorState {
	const row = db
		.select({ enabled: user.twoFactorEnabled, codes: twoFactor.backupCodes })
		.from(user)
		.leftJoin(twoFactor, eq(twoFactor.userId, user.id))
		.where(eq(user.id, userId))
		.get();
	const enabled = row?.enabled ?? false;
	return {
		enabled,
		required: requiresTwoFactor(db, userId),
		recoveryCodesLeft: enabled && row?.codes ? (JSON.parse(sealer.open(row.codes)) as string[]).length : null,
	};
}

/**
 * Whether the person is held by the requirement of spec §6.2: the hub requires two-factor for admins, they are one,
 * and they do not use it.
 */
export function requiresTwoFactor(db: HubDatabase, userId: string): boolean {
	if (!readSecuritySettings(db).requireTwoFactorForAdmins) return false;
	const row = db
		.select({ role: user.role, enabled: user.twoFactorEnabled })
		.from(user)
		.where(eq(user.id, userId))
		.get();
	return row?.role === "admin" && !row.enabled;
}

/**
 * Turns a person's two-factor off for them (spec §6.2): by an admin (`actor`), or by the hub at start (`actor: null`,
 * "System"). Their sessions end, `two_factor.reset` is audited, and with e-mail on they are told. False when they did
 * not use two-factor, and nothing changes.
 */
export function resetTwoFactor(
	db: HubDatabase,
	userId: string,
	{ actor, emailOn }: { actor: string | null; emailOn: boolean },
): boolean {
	return db.transaction((tx) => {
		const { changes } = tx
			.update(user)
			.set({ twoFactorEnabled: false })
			.where(and(eq(user.id, userId), eq(user.twoFactorEnabled, true)))
			.run();
		if (changes === 0) return false;
		tx.delete(twoFactor).where(eq(twoFactor.userId, userId)).run();
		tx.delete(session).where(eq(session.userId, userId)).run();
		recordAudit(tx, { actor, action: "two_factor.reset", target: { kind: "user", id: userId } });
		const by = actor === null ? "system" : "admin";
		if (emailOn) enqueue(tx, { kind: "email.send", payload: { template: "twoFactorDisabled", userId, by } });
		return true;
	});
}

/**
 * `FIXTHISPLZ_RESET_TWO_FACTOR` at start (spec §4): turns that account's two-factor off by "System"; warns while the
 * variable is set, and when it names no account.
 */
export function applyTwoFactorReset(
	{ db, config, log }: { db: HubDatabase; config: Config; log: Log },
	emailOn: boolean,
) {
	const email = config.resetTwoFactor;
	if (!email) return;
	log({ level: "warn", message: "FIXTHISPLZ_RESET_TWO_FACTOR is set: remove it once the hub has started" });
	const userId = userIdByEmail(db, email);
	if (!userId) {
		log({ level: "warn", message: "FIXTHISPLZ_RESET_TWO_FACTOR names no account" });
		return;
	}
	resetTwoFactor(db, userId, { actor: null, emailOn });
}
