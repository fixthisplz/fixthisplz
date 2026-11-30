import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { listAudit } from "../src/server/audit.js";
import { insertAccount } from "../src/server/auth/accounts.js";
import {
	applyTwoFactorReset,
	recoveryCodes,
	requiresTwoFactor,
	resetTwoFactor,
} from "../src/server/auth/two-factor.js";
import { loadConfig } from "../src/server/config.js";
import { jobs, session, twoFactor, user } from "../src/server/db/schema/index.js";
import type { LogEntry } from "../src/server/log.js";
import { changeSecuritySettings } from "../src/server/settings.js";
import { deleteUser } from "../src/server/team.js";
import { HUB_URL, testDatabase } from "./helpers.js";

function withPeople() {
	const { db, dataDir } = testDatabase();
	const person = (email: string, role: "admin" | "member", on = false) => {
		const id = insertAccount(db, { name: email, email, role, passwordHash: "unused" });
		if (on) {
			db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, id)).run();
			db.insert(twoFactor)
				.values({ id: `t-${id}`, userId: id, secret: "s", backupCodes: "b" })
				.run();
			db.insert(session)
				.values({ id: `s-${id}`, token: `token-${id}`, userId: id, expiresAt: new Date(Date.now() + 86_400_000) })
				.run();
		}
		return id;
	};
	return {
		db,
		dataDir,
		ada: person("ada@example.com", "admin", true),
		bob: person("bob@example.com", "admin"),
		mia: person("mia@example.com", "member"),
	};
}

const enabled = (db: ReturnType<typeof withPeople>["db"], id: string) =>
	db.select({ on: user.twoFactorEnabled }).from(user).where(eq(user.id, id)).get()?.on;

describe("recoveryCodes()", () => {
	it("makes as many different codes as asked, of two groups of five letters and digits", () => {
		const codes = recoveryCodes(12);

		expect(codes).toHaveLength(12);
		expect(new Set(codes).size).toBe(12);
		for (const code of codes) expect(code).toMatch(/^[a-z0-9]{5}-[a-z0-9]{5}$/);
	});

	it("never uses the look-alikes 0, o, 1, l and i, so a code copied by hand is read back right", () => {
		const characters = new Set(recoveryCodes(200).join("").replaceAll("-", ""));

		for (const lookAlike of "0o1li") expect(characters.has(lookAlike), lookAlike).toBe(false);
	});
});

describe("requiresTwoFactor()", () => {
	it("holds an admin without two-factor while the hub requires it, never a member or an admin who uses it", () => {
		const { db, ada, bob, mia } = withPeople();

		expect([ada, bob, mia].map((id) => requiresTwoFactor(db, id))).toEqual([false, false, false]);
		changeSecuritySettings(db, { requireTwoFactorForAdmins: true });
		expect([ada, bob, mia].map((id) => requiresTwoFactor(db, id))).toEqual([false, true, false]);
	});
});

describe("resetTwoFactor()", () => {
	it("turns it off, ends the sessions, audits the target and queues the e-mail when e-mail is on", () => {
		const { db, ada, bob } = withPeople();

		expect(resetTwoFactor(db, ada, { actor: bob, emailOn: true })).toBe(true);

		expect(enabled(db, ada)).toBe(false);
		expect(db.select().from(twoFactor).all()).toEqual([]);
		expect(db.select().from(session).all()).toEqual([]);
		const [entry] = listAudit(db, {}).entries;
		expect(entry).toMatchObject({ action: "two_factor.reset", target: { kind: "user", id: ada } });
		expect(db.select({ payload: jobs.payload }).from(jobs).all()).toEqual([
			{ payload: { template: "twoFactorDisabled", userId: ada, by: "admin" } },
		]);
	});

	it("answers false for someone without two-factor, changing nothing", () => {
		const { db, bob } = withPeople();

		expect(resetTwoFactor(db, bob, { actor: null, emailOn: true })).toBe(false);
		expect(listAudit(db, {}).entries).toEqual([]);
	});

	it("answers false for someone who started the setup and never confirmed it, changing nothing", () => {
		const { db, bob } = withPeople();
		db.insert(twoFactor).values({ id: "t-bob", userId: bob, secret: "s", backupCodes: "b", verified: false }).run();
		db.insert(session)
			.values({ id: "s-bob", token: "token-bob", userId: bob, expiresAt: new Date(Date.now() + 86_400_000) })
			.run();

		expect(resetTwoFactor(db, bob, { actor: null, emailOn: true })).toBe(false);
		expect(db.select().from(twoFactor).where(eq(twoFactor.userId, bob)).all()).toHaveLength(1);
		expect(db.select().from(session).where(eq(session.userId, bob)).all()).toHaveLength(1);
		expect(listAudit(db, {}).entries).toEqual([]);
		expect(db.select().from(jobs).all()).toEqual([]);
	});
});

describe("applyTwoFactorReset()", () => {
	const configOf = (dataDir: string, email?: string) =>
		loadConfig({
			FIXTHISPLZ_SECRET: Buffer.alloc(32, 1).toString("base64"),
			FIXTHISPLZ_URL: HUB_URL,
			FIXTHISPLZ_DATA_DIR: dataDir,
			...(email && { FIXTHISPLZ_RESET_TWO_FACTOR: email }),
		});

	it("turns off the two-factor of FIXTHISPLZ_RESET_TWO_FACTOR's account at start, by System, and warns to remove it", () => {
		const { db, dataDir, ada } = withPeople();
		const logs: LogEntry[] = [];

		applyTwoFactorReset({ db, config: configOf(dataDir, "ADA@example.com"), log: (entry) => logs.push(entry) }, false);

		expect(enabled(db, ada)).toBe(false);
		expect(listAudit(db, {}).entries[0]).toMatchObject({ action: "two_factor.reset", actor: null });
		expect(logs).toContainEqual(expect.objectContaining({ level: "warn", message: expect.stringContaining("remove") }));
	});

	it("only warns for an unknown address, and does nothing without the variable", () => {
		const { db, dataDir, ada } = withPeople();
		const logs: LogEntry[] = [];
		const log = (entry: LogEntry) => logs.push(entry);

		applyTwoFactorReset({ db, config: configOf(dataDir, "nobody@example.com"), log }, false);
		applyTwoFactorReset({ db, config: configOf(dataDir), log }, false);

		expect(enabled(db, ada)).toBe(true);
		expect(logs.map((entry) => entry.message)).toEqual([
			"FIXTHISPLZ_RESET_TWO_FACTOR is set: remove it once the hub has started",
			"FIXTHISPLZ_RESET_TWO_FACTOR names no account",
		]);
	});

	it("refuses a value that is not an e-mail", () => {
		expect(() =>
			loadConfig({
				FIXTHISPLZ_SECRET: Buffer.alloc(32, 1).toString("base64"),
				FIXTHISPLZ_URL: HUB_URL,
				FIXTHISPLZ_RESET_TWO_FACTOR: "ada",
			}),
		).toThrow(/FIXTHISPLZ_RESET_TWO_FACTOR must be an e-mail/);
	});
});

describe("deleting a person", () => {
	it("deletes their two-factor row", () => {
		const { db, ada, bob } = withPeople();

		deleteUser(db, bob, ada);

		expect(db.select().from(twoFactor).all()).toEqual([]);
	});
});
