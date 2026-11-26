import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveKey, sameSecret, sealer } from "../src/server/crypto.js";

describe("deriveKey", () => {
	const secret = randomBytes(32);

	it("derives the same 32-byte key from the same secret and purpose", () => {
		const key = deriveKey(secret, "sessions");

		expect(key).toHaveLength(32);
		expect(deriveKey(secret, "sessions")).toEqual(key);
	});

	it("derives a different key for each purpose and each secret", () => {
		const key = deriveKey(secret, "sessions");

		expect(deriveKey(secret, "csrf")).not.toEqual(key);
		expect(deriveKey(randomBytes(32), "sessions")).not.toEqual(key);
	});

	it("never returns the secret itself", () => {
		expect(deriveKey(secret, "sessions")).not.toEqual(secret);
	});
});

describe("sameSecret", () => {
	it.each([
		["equal strings", "s3cret-code", "s3cret-code", true],
		["different strings of the same length", "s3cret-code", "s3cret-cod3", false],
		["strings of different lengths", "s3cret-code", "s3cret", false],
		["an empty guess", "s3cret-code", "", false],
	])("compares %s", (_case, expected, given, result) => {
		expect(sameSecret(expected, given)).toBe(result);
	});
});

describe("sealer", () => {
	const secret = randomBytes(32);
	const box = sealer(secret, "job payload");
	const TEXT = "invitation token abc";

	it("opens what it seals, under the same secret and purpose", () => {
		expect(box.open(box.seal(TEXT))).toBe(TEXT);
		expect(sealer(secret, "job payload").open(box.seal(TEXT))).toBe(TEXT);
	});

	it("seals into the v1 format, never in clear, with a new IV each time", () => {
		const sealed = box.seal(TEXT);

		expect(sealed).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
		expect(Buffer.from(sealed.slice(3), "base64url").toString("latin1")).not.toContain("token");
		expect(box.seal(TEXT)).not.toBe(sealed);
	});

	it("cannot open a value sealed for another purpose or under another secret", () => {
		const sealed = box.seal(TEXT);

		expect(() => sealer(secret, "webhook url").open(sealed)).toThrow();
		expect(() => sealer(randomBytes(32), "job payload").open(sealed)).toThrow();
	});

	it("refuses a value that was changed", () => {
		const bytes = Buffer.from(box.seal(TEXT).slice(3), "base64url");
		for (const index of [0, 12, bytes.length - 1]) {
			const tampered = Buffer.from(bytes);
			tampered[index] = (tampered[index] as number) ^ 1;

			expect(() => box.open(`v1.${tampered.toString("base64url")}`)).toThrow();
		}
	});

	it.each([
		["an unknown prefix", (sealed: string) => `v2${sealed.slice(2)}`],
		["no prefix", (sealed: string) => sealed.slice(3)],
		["a truncated value", (sealed: string) => sealed.slice(0, 20)],
	])("refuses %s", (_case, change) => {
		expect(() => box.open(change(box.seal(TEXT)))).toThrow();
	});
});
