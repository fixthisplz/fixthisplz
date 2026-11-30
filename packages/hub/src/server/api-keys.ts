import { createHash, randomBytes } from "node:crypto";
import { and, asc, count, eq, isNull, lte, or } from "drizzle-orm";
import type { ApiKey, HubApiKey } from "../shared/api-keys.js";
import type { SecuritySettings } from "../shared/settings-values.js";
import { recordAudit } from "./audit.js";
import type { HubDatabase } from "./db/database.js";
import { apiKeys, user } from "./db/schema/index.js";
import { WindowLimit } from "./ingest/rate-limit.js";
import { enqueue } from "./jobs/queue.js";
import { readSecuritySettings } from "./settings.js";

/** How often a key's last use is written at most (spec §10.6: inner mechanics, not a setting). */
export const LAST_USED_EVERY_MS = 60_000;

const DAY_MS = 86_400_000;

/** What a person asks for when creating a key; `expiresAt` null never expires. */
export interface NewApiKey {
	name: string;
	readOnly: boolean;
	expiresAt: Date | null;
}

/** A key found by its secret: its owner and what the audit and the rules need. */
export interface FoundApiKey {
	id: number;
	userId: string;
	name: string;
	prefix: string;
	readOnly: boolean;
}

const hashKey = (secret: string) => createHash("sha256").update(secret).digest("base64url");

const listed = {
	id: apiKeys.id,
	name: apiKeys.name,
	prefix: apiKeys.prefix,
	readOnly: apiKeys.readOnly,
	createdAt: apiKeys.createdAt,
	expiresAt: apiKeys.expiresAt,
	lastUsedAt: apiKeys.lastUsedAt,
};

function describeKey(row: {
	id: number;
	name: string;
	prefix: string;
	readOnly: boolean;
	createdAt: Date;
	expiresAt: Date | null;
	lastUsedAt: Date | null;
}): ApiKey {
	return {
		id: row.id,
		name: row.name,
		prefix: row.prefix,
		readOnly: row.readOnly,
		createdAt: row.createdAt.toISOString(),
		expiresAt: row.expiresAt?.toISOString() ?? null,
		lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
	};
}

/**
 * Creates a personal key (spec §6.5): `sk_` and 32 random bytes in base64url, answered this once with the key as lists
 * show it; only its SHA-256 and prefix are stored. Refused as `limit` past the keys per person and as `lifetime` for
 * an expiry not in the future or past the longest lifetime (never expiring included while there is one). Audited, and
 * with `emailOwner` (e-mail is on) the owner's `apiKeyCreated` e-mail queued in the same transaction.
 */
export function createApiKey(
	db: HubDatabase,
	userId: string,
	{ name, readOnly, expiresAt }: NewApiKey,
	limits: SecuritySettings,
	{ now = new Date(), emailOwner = false }: { now?: Date; emailOwner?: boolean } = {},
): { key: ApiKey; secret: string } | "limit" | "lifetime" {
	const longest = limits.apiKeyMaxLifetimeDays;
	if (expiresAt === null ? longest !== null : expiresAt <= now) return "lifetime";
	if (expiresAt !== null && longest !== null && expiresAt.getTime() > now.getTime() + longest * DAY_MS) {
		return "lifetime";
	}
	const secret = `sk_${randomBytes(32).toString("base64url")}`;
	return db.transaction((tx) => {
		const held = tx.select({ held: count() }).from(apiKeys).where(eq(apiKeys.userId, userId)).get()?.held ?? 0;
		if (held >= limits.apiKeysPerPerson) return "limit";
		const row = tx
			.insert(apiKeys)
			.values({
				userId,
				name,
				prefix: secret.slice(0, 11),
				tokenHash: hashKey(secret),
				readOnly,
				createdAt: now,
				expiresAt,
			})
			.returning(listed)
			.get();
		recordAudit(tx, {
			actor: userId,
			action: "api_key.created",
			target: { kind: "api_key", id: row.id },
			data: { name, readOnly, expiresAt: expiresAt?.toISOString() ?? null },
		});
		if (emailOwner) {
			enqueue(tx, {
				kind: "email.send",
				payload: { template: "apiKeyCreated", userId, keyName: name, prefix: row.prefix },
			});
		}
		return { key: describeKey(row), secret };
	});
}

/** The unexpired key a secret is, with its owner; undefined for an unknown, revoked or expired one. */
export function findApiKey(db: HubDatabase, secret: string, now = new Date()): FoundApiKey | undefined {
	const row = db
		.select({
			id: apiKeys.id,
			userId: apiKeys.userId,
			name: apiKeys.name,
			prefix: apiKeys.prefix,
			readOnly: apiKeys.readOnly,
			expiresAt: apiKeys.expiresAt,
		})
		.from(apiKeys)
		.where(eq(apiKeys.tokenHash, hashKey(secret)))
		.get();
	if (!row || (row.expiresAt !== null && row.expiresAt <= now)) return undefined;
	const { expiresAt: _expiresAt, ...found } = row;
	return found;
}

/** One person's keys, oldest first, expired ones included (Profile → API keys). */
export function listOwnKeys(db: HubDatabase, userId: string): ApiKey[] {
	return db
		.select(listed)
		.from(apiKeys)
		.where(eq(apiKeys.userId, userId))
		.orderBy(asc(apiKeys.createdAt), asc(apiKeys.id))
		.all()
		.map(describeKey);
}

/** Every key of the hub with its owner, oldest first (Settings → Security). */
export function listAllKeys(db: HubDatabase): HubApiKey[] {
	return db
		.select({ ...listed, ownerId: user.id, ownerName: user.name })
		.from(apiKeys)
		.innerJoin(user, eq(user.id, apiKeys.userId))
		.orderBy(asc(apiKeys.createdAt), asc(apiKeys.id))
		.all()
		.map(({ ownerId, ownerName, ...row }) => ({ ...describeKey(row), owner: { id: ownerId, name: ownerName } }));
}

/**
 * Deletes a key and audits it (`by` the owner when `ownerId` is given, which limits it to that person's keys; an admin
 * otherwise); false when there is no such key.
 */
export function revokeApiKey(db: HubDatabase, id: number, { actor, ownerId }: { actor: string; ownerId?: string }) {
	return db.transaction((tx) => {
		const ownership = ownerId === undefined ? undefined : eq(apiKeys.userId, ownerId);
		const row = tx
			.delete(apiKeys)
			.where(and(eq(apiKeys.id, id), ownership))
			.returning({ name: apiKeys.name })
			.get();
		if (!row) return false;
		recordAudit(tx, {
			actor,
			action: "api_key.revoked",
			target: { kind: "api_key", id },
			data: { name: row.name, by: ownerId === undefined ? "admin" : "owner" },
		});
		return true;
	});
}

/** Writes a key's last use unless it was written less than `LAST_USED_EVERY_MS` ago; whether it wrote. */
export function touchLastUsed(db: HubDatabase, id: number, now = new Date()): boolean {
	const { changes } = db
		.update(apiKeys)
		.set({ lastUsedAt: now })
		.where(
			and(
				eq(apiKeys.id, id),
				or(isNull(apiKeys.lastUsedAt), lte(apiKeys.lastUsedAt, new Date(now.getTime() - LAST_USED_EVERY_MS))),
			),
		)
		.run();
	return changes > 0;
}

/**
 * The API key limits (spec §6.5), in memory, each reading Settings → Security on every take so a change applies at
 * once: requests a minute per key (`perKey`, by key id), and invalid keys per client address within their window
 * (`invalidPerAddress`, by `addressBucket()`).
 */
export interface KeyLimits {
	perKey: WindowLimit;
	invalidPerAddress: WindowLimit;
}

export function createKeyLimits(db: HubDatabase): KeyLimits {
	const limits = () => readSecuritySettings(db);
	return {
		perKey: new WindowLimit(() => limits().apiKeyRequestsPerMinute, 60_000),
		invalidPerAddress: new WindowLimit(
			() => limits().invalidKeysPerAddress,
			() => limits().invalidKeysWindowMinutes * 60_000,
		),
	};
}
