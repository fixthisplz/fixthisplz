import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { deriveKey } from "./crypto.js";

/** Prefix of the stored format: `v1.` then base64url of IV (12 bytes) ‖ ciphertext ‖ GCM tag (16 bytes). */
const VERSION = "v1.";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Encrypts, decrypts and hashes reporter e-mails with keys derived from `FIXTHISPLZ_SECRET` (spec §11). */
export interface ReporterEmailCrypto {
	/** The address encrypted with AES-256-GCM under a random IV, as stored in `reports.reporter_email_enc`. */
	encrypt(email: string): string;
	/** The address back; throws when the value was changed, comes from another secret or has an unknown format. */
	decrypt(stored: string): string;
	/** HMAC-SHA-256 (hex) of the trimmed, lower-cased address: finds a reporter's reports without decrypting them. */
	hash(email: string): string;
}

/** Builds the reporter e-mail crypto from the hub's secret; each key has its own HKDF purpose. */
export function reporterEmailCrypto(secret: Buffer): ReporterEmailCrypto {
	const encryptionKey = deriveKey(secret, "reporter e-mail encryption");
	const hashKey = deriveKey(secret, "reporter e-mail hash");

	return {
		encrypt(email) {
			const iv = randomBytes(IV_BYTES);
			const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
			const ciphertext = Buffer.concat([cipher.update(email, "utf8"), cipher.final()]);
			return VERSION + Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString("base64url");
		},
		decrypt(stored) {
			if (!stored.startsWith(VERSION)) throw new Error("Unknown reporter e-mail format");
			const bytes = Buffer.from(stored.slice(VERSION.length), "base64url");
			if (bytes.length < IV_BYTES + TAG_BYTES) throw new Error("Truncated reporter e-mail");
			const decipher = createDecipheriv("aes-256-gcm", encryptionKey, bytes.subarray(0, IV_BYTES), {
				authTagLength: TAG_BYTES,
			});
			decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
			return Buffer.concat([
				decipher.update(bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES)),
				decipher.final(),
			]).toString("utf8");
		},
		hash(email) {
			return createHmac("sha256", hashKey).update(email.trim().toLowerCase(), "utf8").digest("hex");
		},
	};
}
