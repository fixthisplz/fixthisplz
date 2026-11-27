import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { keyring } from "../src/server/crypto.js";
import { settings } from "../src/server/db/schema/index.js";
import {
	mailServerSealer,
	readMailServer,
	removeMailServer,
	saveMailServer,
} from "../src/server/notify/mail-server.js";
import { mailServerInputSchema } from "../src/shared/settings.js";
import { testDatabase } from "./helpers.js";

const SERVER = {
	host: "smtp.example.com",
	port: 587,
	security: "starttls" as const,
	user: "hub",
	password: "s3cret-smtp",
	from: "Acme bugs <bugs@example.com>",
};

function store() {
	const { db } = testDatabase();
	const secret = randomBytes(32);
	return { db, secret, seal: mailServerSealer({ secret }) };
}

describe("the stored mail server", () => {
	it("is saved with its password sealed, never stored or read back in clear", () => {
		const { db, secret, seal } = store();

		saveMailServer(db, seal, SERVER);

		const stored = readMailServer(db);
		expect(stored).toMatchObject({ host: "smtp.example.com", port: 587, security: "starttls", user: "hub" });
		expect(stored?.from).toBe(SERVER.from);
		expect(JSON.stringify(db.select().from(settings).all())).not.toContain(SERVER.password);
		expect(seal.open(stored?.passwordSealed ?? "")).toBe(SERVER.password);
		expect(() => keyring({ secret }, "job payload").open(stored?.passwordSealed ?? "")).toThrow();
	});

	it("keeps the stored password when none is sent and only the sender changes, and removes it on null", () => {
		const { db, seal } = store();
		saveMailServer(db, seal, SERVER);
		const { password: _left, ...withoutPassword } = SERVER;

		saveMailServer(db, seal, { ...withoutPassword, from: "bugs@example.com" });
		expect(readMailServer(db)?.from).toBe("bugs@example.com");
		expect(seal.open(readMailServer(db)?.passwordSealed ?? "")).toBe(SERVER.password);

		saveMailServer(db, seal, { ...withoutPassword, password: null });
		expect(readMailServer(db)?.passwordSealed).toBeNull();
	});

	// The stored password is never shown again: it must not follow the server elsewhere, or to a clear-text session.
	it.each([
		["host", { host: "attacker.example" }],
		["port", { port: 25 }],
		["security", { security: "none" as const }],
		["user", { user: "someone-else" }],
	])("refuses to keep the stored password once the %s changes", (_field, change) => {
		const { db, seal } = store();
		saveMailServer(db, seal, SERVER);
		const { password: _left, ...withoutPassword } = SERVER;

		expect(saveMailServer(db, seal, { ...withoutPassword, ...change })).toBe("password needed");
		expect(readMailServer(db)).toMatchObject({ host: SERVER.host, port: SERVER.port, security: SERVER.security });

		saveMailServer(db, seal, { ...withoutPassword, ...change, password: "typed-again" });
		expect(seal.open(readMailServer(db)?.passwordSealed ?? "")).toBe("typed-again");
	});

	it("drops the stored password with the user, no password being needed without one", () => {
		const { db, seal } = store();
		saveMailServer(db, seal, SERVER);
		const { password: _left, ...withoutPassword } = SERVER;

		saveMailServer(db, seal, { ...withoutPassword, host: "relay.example.com", user: null });
		expect(readMailServer(db)).toMatchObject({ host: "relay.example.com", user: null, passwordSealed: null });
	});

	it("is gone once removed", () => {
		const { db, seal } = store();
		saveMailServer(db, seal, SERVER);
		removeMailServer(db);
		expect(readMailServer(db)).toBeUndefined();
	});
});

describe("mailServerInputSchema", () => {
	it.each([
		["a host name", { host: "mail.example.com" }],
		["an IPv4 address", { host: "192.0.2.10" }],
		["an IPv6 address", { host: "2001:db8::1" }],
		["a bare sender address", { from: "bugs@example.com" }],
		["no user", { user: null, password: undefined }],
	])("accepts %s", (_case, change) => {
		expect(mailServerInputSchema.safeParse({ ...SERVER, ...change }).success).toBe(true);
	});

	it.each([
		["an empty host", { host: "" }],
		["a host with a scheme", { host: "smtp://mail.example.com" }],
		["a host with a space", { host: "mail example.com" }],
		["port 0", { port: 0 }],
		["port 65536", { port: 65536 }],
		["an unknown security", { security: "ssl" }],
		["a sender that is not an address", { from: "Acme bugs" }],
		["a sender with a broken address", { from: "Acme <bugs@>" }],
		["an unknown field", { colour: "red" }],
	])("refuses %s", (_case, change) => {
		expect(mailServerInputSchema.safeParse({ ...SERVER, ...change }).success).toBe(false);
	});
});
