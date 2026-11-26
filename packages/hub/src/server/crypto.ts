import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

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

/** Prefix of the sealed format: `v1.` then base64url of IV (12 bytes) ‖ ciphertext ‖ GCM tag (16 bytes). */
const VERSION = "v1.";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Seals and opens texts stored in the database with one key (spec §5.1, §11). */
export interface Sealer {
	/** The text encrypted with AES-256-GCM under a random IV. */
	seal(text: string): string;
	/** The text back; throws when the value was changed, comes from another secret or purpose, or has an unknown format. */
	open(sealed: string): string;
}

/** A sealer whose key is derived from the hub's secret for one purpose (`"job payload"`, `"webhook url"`…). */
export function sealer(secret: Buffer, purpose: string): Sealer {
	const key = deriveKey(secret, purpose);
	return {
		seal(text) {
			const iv = randomBytes(IV_BYTES);
			const cipher = createCipheriv("aes-256-gcm", key, iv);
			const ciphertext = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
			return VERSION + Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString("base64url");
		},
		open(sealed) {
			if (!sealed.startsWith(VERSION)) throw new Error("Unknown sealed format");
			const bytes = Buffer.from(sealed.slice(VERSION.length), "base64url");
			if (bytes.length < IV_BYTES + TAG_BYTES) throw new Error("Truncated sealed value");
			const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, IV_BYTES), {
				authTagLength: TAG_BYTES,
			});
			decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
			return Buffer.concat([
				decipher.update(bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES)),
				decipher.final(),
			]).toString("utf8");
		},
	};
}
