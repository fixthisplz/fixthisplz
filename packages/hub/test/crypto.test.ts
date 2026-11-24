import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveKey, sameSecret } from "../src/server/crypto.js";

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
