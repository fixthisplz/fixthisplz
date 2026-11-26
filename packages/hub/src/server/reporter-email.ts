import { createHmac } from "node:crypto";
import { deriveKey, sealer } from "./crypto.js";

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
	const box = sealer(secret, "reporter e-mail encryption");
	const hashKey = deriveKey(secret, "reporter e-mail hash");

	return {
		encrypt: (email) => box.seal(email),
		decrypt: (stored) => box.open(stored),
		hash(email) {
			return createHmac("sha256", hashKey).update(email.trim().toLowerCase(), "utf8").digest("hex");
		},
	};
}
