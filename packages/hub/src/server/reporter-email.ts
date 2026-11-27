import { createHmac } from "node:crypto";
import { deriveKey, keyring, type Secrets } from "./crypto.js";

/** Encrypts, decrypts and hashes reporter e-mails with keys derived from `FIXTHISPLZ_SECRET` (spec §11.1). */
export interface ReporterEmailCrypto {
	/** The address encrypted with AES-256-GCM under a random IV, as stored in `reports.reporter_email_enc`. */
	encrypt(email: string): string;
	/** The address back, during a rotation from the previous secret too; throws when the value was changed, comes from another secret or has an unknown format. */
	decrypt(stored: string): string;
	/** Whether the stored value opens with the current secret (the reseal moves the others). */
	isCurrent(stored: string): boolean;
	/** HMAC-SHA-256 (hex) of the trimmed, lower-cased address, with the current secret: finds a reporter's reports without decrypting them. */
	hash(email: string): string;
	/** The address's hash with the current secret, then with the previous one during a rotation: what a lookup matches. */
	hashes(email: string): string[];
}

/** Builds the reporter e-mail crypto from the hub's secrets; each key has its own HKDF purpose. */
export function reporterEmailCrypto(secrets: Secrets): ReporterEmailCrypto {
	const box = keyring(secrets, "reporter e-mail encryption");
	const keys = [secrets.secret, ...(secrets.previousSecret ? [secrets.previousSecret] : [])].map((secret) =>
		deriveKey(secret, "reporter e-mail hash"),
	);
	const hashWith = (key: Buffer, email: string) =>
		createHmac("sha256", key).update(email.trim().toLowerCase(), "utf8").digest("hex");

	return {
		encrypt: (email) => box.seal(email),
		decrypt: (stored) => box.open(stored),
		isCurrent: (stored) => box.isCurrent(stored),
		hash: (email) => hashWith(keys[0] as Buffer, email),
		hashes: (email) => keys.map((key) => hashWith(key, email)),
	};
}
