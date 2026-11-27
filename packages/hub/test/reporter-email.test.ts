import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { reporterEmailCrypto } from "../src/server/reporter-email.js";

const EMAIL = "Claire.Dupont@Example.fr";

describe("reporterEmailCrypto", () => {
	const secret = randomBytes(32);
	const crypto = reporterEmailCrypto({ secret: secret });

	it("decrypts what it encrypts", () => {
		expect(crypto.decrypt(crypto.encrypt(EMAIL))).toBe(EMAIL);
	});

	it("still opens an address stored by an earlier version of the hub", () => {
		const stored = "v1.fximHGZmRGKZKCp2BbDz6E7VDdqia5D0UTxpUgNXmKf6zJ96IcRaiYpQpSzboFbMVHZGJw";

		expect(reporterEmailCrypto({ secret: Buffer.alloc(32, 7) }).decrypt(stored)).toBe(EMAIL);
	});

	it("never stores the address in clear and starts with its format version", () => {
		const stored = crypto.encrypt(EMAIL);

		expect(stored).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
		expect(stored.toLowerCase()).not.toContain("claire");
		expect(Buffer.from(stored.slice(3), "base64url").toString("latin1")).not.toContain("Claire");
	});

	it("uses a new IV each time, so the same address gives different values", () => {
		const first = crypto.encrypt(EMAIL);
		const second = crypto.encrypt(EMAIL);

		expect(first).not.toBe(second);
		expect(Buffer.from(first.slice(3), "base64url").subarray(0, 12)).not.toEqual(
			Buffer.from(second.slice(3), "base64url").subarray(0, 12),
		);
	});

	it("refuses a value that was changed", () => {
		const bytes = Buffer.from(crypto.encrypt(EMAIL).slice(3), "base64url");
		for (const index of [0, 12, bytes.length - 1]) {
			const tampered = Buffer.from(bytes);
			tampered[index] = (tampered[index] as number) ^ 1;

			expect(() => crypto.decrypt(`v1.${tampered.toString("base64url")}`)).toThrow();
		}
	});

	it("refuses a value encrypted with another secret", () => {
		const other = reporterEmailCrypto({ secret: randomBytes(32) });

		expect(() => other.decrypt(crypto.encrypt(EMAIL))).toThrow();
	});

	it.each([
		["an unknown version", (stored: string) => `v2${stored.slice(2)}`],
		["no version", (stored: string) => stored.slice(3)],
		["a truncated value", (stored: string) => stored.slice(0, 20)],
	])("refuses %s", (_case, change) => {
		expect(() => crypto.decrypt(change(crypto.encrypt(EMAIL)))).toThrow();
	});

	it("hashes the same address the same way, whatever its case and surrounding spaces", () => {
		const hash = crypto.hash(EMAIL);

		expect(hash).toMatch(/^[0-9a-f]{64}$/);
		expect(crypto.hash("  claire.dupont@example.FR ")).toBe(hash);
		expect(reporterEmailCrypto({ secret: secret }).hash(EMAIL)).toBe(hash);
	});

	it("hashes different addresses, or the same one under another secret, differently", () => {
		const hash = crypto.hash(EMAIL);

		expect(crypto.hash("claire.dupond@example.fr")).not.toBe(hash);
		expect(reporterEmailCrypto({ secret: randomBytes(32) }).hash(EMAIL)).not.toBe(hash);
	});
});
