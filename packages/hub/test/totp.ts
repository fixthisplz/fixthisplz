// Without Vitest, so the end-to-end tests import it too.
import { createHmac } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/**
 * The code an authenticator app shows for a base32 `secret` at `at` (RFC 6238: HMAC-SHA-1, 6 digits, 30 seconds),
 * computed with `node:crypto` alone, so the tests check the hub against the standard rather than against itself.
 */
export function totpCode(secret: string, at = Date.now()): string {
	const bits = [...secret.toUpperCase().replace(/=+$/, "")]
		.map((char) => BASE32.indexOf(char).toString(2).padStart(5, "0"))
		.join("");
	const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
	const mac = createHmac("sha1", key).update(counter).digest();
	const offset = (mac.at(-1) ?? 0) & 15;
	return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
