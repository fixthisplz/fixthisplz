import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
	createApiKey,
	findApiKey,
	LAST_USED_EVERY_MS,
	listAllKeys,
	listOwnKeys,
	revokeApiKey,
	touchLastUsed,
} from "../src/server/api-keys.js";
import { insertAccount } from "../src/server/auth/accounts.js";
import { apiKeys, auditLog, user } from "../src/server/db/schema/index.js";
import { DEFAULT_SECURITY_SETTINGS } from "../src/shared/settings-values.js";
import { testDatabase } from "./helpers.js";

const DAY = 86_400_000;
const NOW = new Date("2026-11-27T10:00:00Z");

function withPeople() {
	const { db } = testDatabase();
	const person = (name: string, email: string) =>
		insertAccount(db, { name, email, role: "member", passwordHash: "unused" });
	return { db, ada: person("Ada", "ada@example.com"), bob: person("Bob", "bob@example.com") };
}

const input = { name: "Exports", readOnly: false, expiresAt: new Date(NOW.getTime() + 90 * DAY) };

describe("createApiKey()", () => {
	it("answers the key once as sk_ and 32 random bytes and stores only its SHA-256 and prefix", () => {
		const { db, ada } = withPeople();

		const created = createApiKey(db, ada, input, DEFAULT_SECURITY_SETTINGS, { now: NOW });

		if (typeof created === "string") throw new Error(created);
		expect(created.secret).toMatch(/^sk_[A-Za-z0-9_-]{43}$/);
		expect(created.key).toEqual({
			id: expect.any(Number),
			name: "Exports",
			prefix: created.secret.slice(0, 11),
			readOnly: false,
			createdAt: NOW.toISOString(),
			expiresAt: input.expiresAt.toISOString(),
			lastUsedAt: null,
		});
		const [row] = db.select().from(apiKeys).all();
		expect(row?.tokenHash).toBe(createHash("sha256").update(created.secret).digest("base64url"));
		expect(JSON.stringify(row)).not.toContain(created.secret);
		expect(db.select().from(auditLog).all()).toMatchObject([
			{
				actorId: ada,
				action: "api_key.created",
				targetId: String(created.key.id),
				data: { name: "Exports", readOnly: false, expiresAt: input.expiresAt.toISOString() },
			},
		]);
	});

	it("refuses a key past the keys per person, and one past the longest lifetime", () => {
		const { db, ada, bob } = withPeople();
		const limits = { ...DEFAULT_SECURITY_SETTINGS, apiKeysPerPerson: 1, apiKeyMaxLifetimeDays: 30 };
		const in30Days = new Date(NOW.getTime() + 30 * DAY);

		expect(createApiKey(db, ada, { ...input, expiresAt: new Date(in30Days.getTime() + 1) }, limits, { now: NOW })).toBe(
			"lifetime",
		);
		expect(createApiKey(db, ada, { ...input, expiresAt: null }, limits, { now: NOW })).toBe("lifetime");
		expect(createApiKey(db, ada, { ...input, expiresAt: NOW }, limits, { now: NOW })).toBe("lifetime");
		expect(typeof createApiKey(db, ada, { ...input, expiresAt: in30Days }, limits, { now: NOW })).toBe("object");
		expect(createApiKey(db, ada, { ...input, expiresAt: in30Days }, limits, { now: NOW })).toBe("limit");
		expect(typeof createApiKey(db, bob, { ...input, expiresAt: in30Days }, limits, { now: NOW })).toBe("object");
	});

	it("takes a key that never expires while the longest lifetime is no limit", () => {
		const { db, ada } = withPeople();
		const limits = { ...DEFAULT_SECURITY_SETTINGS, apiKeyMaxLifetimeDays: null };

		const created = createApiKey(db, ada, { ...input, expiresAt: null }, limits, { now: NOW });

		expect(typeof created === "object" && created.key.expiresAt).toBeNull();
	});
});

describe("findApiKey()", () => {
	it("finds a key by its secret with its owner, and nothing once it expired, was revoked or for another secret", () => {
		const { db, ada } = withPeople();
		const created = createApiKey(db, ada, { ...input, readOnly: true }, DEFAULT_SECURITY_SETTINGS, { now: NOW });
		if (typeof created === "string") throw new Error(created);

		expect(findApiKey(db, created.secret, NOW)).toEqual({
			id: created.key.id,
			userId: ada,
			name: "Exports",
			prefix: created.key.prefix,
			readOnly: true,
		});
		expect(findApiKey(db, `${created.secret}x`, NOW)).toBeUndefined();
		expect(findApiKey(db, created.secret, input.expiresAt)).toBeUndefined();
		revokeApiKey(db, created.key.id, { actor: ada, ownerId: ada });
		expect(findApiKey(db, created.secret, NOW)).toBeUndefined();
	});

	it("goes with its owner", () => {
		const { db, ada } = withPeople();
		const created = createApiKey(db, ada, input, DEFAULT_SECURITY_SETTINGS, { now: NOW });
		if (typeof created === "string") throw new Error(created);

		db.delete(user).run();

		expect(findApiKey(db, created.secret, NOW)).toBeUndefined();
		expect(db.select().from(apiKeys).all()).toEqual([]);
	});
});

describe("listOwnKeys(), listAllKeys()", () => {
	it("lists one's own keys, and every key with its owner, oldest first, expired ones included", () => {
		const { db, ada, bob } = withPeople();
		const make = (userId: string, name: string, at: Date) => {
			const created = createApiKey(db, userId, { ...input, name }, DEFAULT_SECURITY_SETTINGS, { now: at });
			if (typeof created === "string") throw new Error(created);
			return created.key;
		};
		const first = make(ada, "First", NOW);
		const bobs = make(bob, "Bob's", new Date(NOW.getTime() + 1000));
		const second = make(ada, "Second", new Date(NOW.getTime() + 2000));

		expect(listOwnKeys(db, ada)).toEqual([first, second]);
		expect(listAllKeys(db)).toEqual([
			{ ...first, owner: { id: ada, name: "Ada" } },
			{ ...bobs, owner: { id: bob, name: "Bob" } },
			{ ...second, owner: { id: ada, name: "Ada" } },
		]);
	});
});

describe("revokeApiKey()", () => {
	it("deletes the key and audits who revoked it, the owner or an admin; another person's key is not the owner's", () => {
		const { db, ada, bob } = withPeople();
		const created = createApiKey(db, ada, input, DEFAULT_SECURITY_SETTINGS, { now: NOW });
		if (typeof created === "string") throw new Error(created);
		const other = createApiKey(db, ada, { ...input, name: "Other" }, DEFAULT_SECURITY_SETTINGS, { now: NOW });
		if (typeof other === "string") throw new Error(other);

		expect(revokeApiKey(db, created.key.id, { actor: bob, ownerId: bob })).toBe(false);
		expect(revokeApiKey(db, created.key.id, { actor: ada, ownerId: ada })).toBe(true);
		expect(revokeApiKey(db, created.key.id, { actor: ada, ownerId: ada })).toBe(false);
		expect(revokeApiKey(db, other.key.id, { actor: bob })).toBe(true);

		expect(listOwnKeys(db, ada)).toEqual([]);
		const entries = db.select().from(auditLog).where(eq(auditLog.action, "api_key.revoked")).all();
		expect(entries.map(({ actorId, action, targetKind, data }) => ({ actorId, action, targetKind, data }))).toEqual([
			{ actorId: ada, action: "api_key.revoked", targetKind: "api_key", data: { name: "Exports", by: "owner" } },
			{ actorId: bob, action: "api_key.revoked", targetKind: "api_key", data: { name: "Other", by: "admin" } },
		]);
	});
});

describe("touchLastUsed()", () => {
	it("writes the last use at most once a minute per key", () => {
		const { db, ada } = withPeople();
		const created = createApiKey(db, ada, input, DEFAULT_SECURITY_SETTINGS, { now: NOW });
		if (typeof created === "string") throw new Error(created);
		const lastUsed = () => listOwnKeys(db, ada)[0]?.lastUsedAt;

		expect(touchLastUsed(db, created.key.id, NOW)).toBe(true);
		expect(touchLastUsed(db, created.key.id, new Date(NOW.getTime() + LAST_USED_EVERY_MS - 1))).toBe(false);
		expect(lastUsed()).toBe(NOW.toISOString());
		const later = new Date(NOW.getTime() + LAST_USED_EVERY_MS);
		expect(touchLastUsed(db, created.key.id, later)).toBe(true);
		expect(lastUsed()).toBe(later.toISOString());
	});
});
