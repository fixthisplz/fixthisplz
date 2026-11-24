import { createHash, hkdfSync, timingSafeEqual } from "node:crypto";

const KEY_BYTES = 32;

// A fixed salt keeps the derivation reproducible from the secret alone; HKDF only needs the salt to be public.
const SALT = "fixthisplz";

/** Derives a 32-byte key for one purpose (`"sessions"`, `"csrf"`…) from `FIXTHISPLZ_SECRET` with HKDF-SHA256 (spec §4). */
export function deriveKey(secret: Buffer, purpose: string): Buffer {
	return Buffer.from(hkdfSync("sha256", secret, SALT, `fixthisplz ${purpose}`, KEY_BYTES));
}

/** Whether two secrets are equal, in a time that reveals neither their content nor their length. */
export function sameSecret(expected: string, given: string): boolean {
	const digest = (value: string) => createHash("sha256").update(value).digest();
	return timingSafeEqual(digest(expected), digest(given));
}
