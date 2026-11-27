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

/** Prefix of the sealed text format: `v1.` then base64url of IV (12 bytes) ‖ ciphertext ‖ GCM tag (16 bytes). */
const VERSION = "v1.";
/** Header of the sealed binary format (screenshots): `FTP1` then IV ‖ ciphertext ‖ tag. */
const MAGIC = Buffer.from("FTP1", "latin1");
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** The secrets keys derive from: `FIXTHISPLZ_SECRET`, and during a rotation `FIXTHISPLZ_SECRET_PREVIOUS` (spec §11.1). */
export interface Secrets {
	secret: Buffer;
	previousSecret?: Buffer | undefined;
}

/** Seals and opens what the hub stores sealed, texts in the database and files (spec §5.1, §11.1). */
export interface Sealer {
	/** The text encrypted with AES-256-GCM under a random IV, with the current secret. */
	seal(text: string): string;
	/** The text back, with the current secret or else the previous one; throws when the value was changed, comes from another secret or purpose, or has an unknown format. */
	open(sealed: string): string;
	/** `seal()` for bytes, in the `FTP1` format. */
	sealBytes(bytes: Uint8Array): Buffer;
	/** `open()` for bytes sealed by `sealBytes()`. */
	openBytes(sealed: Uint8Array): Buffer;
	/** Whether the value opens with the current secret: false for one only the previous secret opens, or none. */
	isCurrent(sealed: string | Uint8Array): boolean;
}

function encrypt(key: Buffer, plain: Uint8Array): Buffer {
	const iv = randomBytes(IV_BYTES);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	return Buffer.concat([iv, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

function decrypt(key: Buffer, bytes: Buffer): Buffer {
	if (bytes.length < IV_BYTES + TAG_BYTES) throw new Error("Truncated sealed value");
	const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
	decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
	return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES)), decipher.final()]);
}

// The IV ‖ ciphertext ‖ tag of either format.
function payloadOf(sealed: string | Uint8Array): Buffer {
	if (typeof sealed === "string") {
		if (!sealed.startsWith(VERSION)) throw new Error("Unknown sealed format");
		return Buffer.from(sealed.slice(VERSION.length), "base64url");
	}
	const bytes = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength);
	if (!bytes.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Unknown sealed format");
	return bytes.subarray(MAGIC.length);
}

/**
 * The sealer of one purpose (`"job payload"`, `"webhook url"`…), its keys derived from the hub's secrets: it seals
 * with the current secret and opens with the current one, then the previous one during a rotation.
 */
export function keyring({ secret, previousSecret }: Secrets, purpose: string): Sealer {
	const current = deriveKey(secret, purpose);
	const previous = previousSecret && deriveKey(previousSecret, purpose);
	const open = (sealed: string | Uint8Array): Buffer => {
		const payload = payloadOf(sealed);
		try {
			return decrypt(current, payload);
		} catch (error) {
			if (!previous) throw error;
			return decrypt(previous, payload);
		}
	};
	return {
		seal: (text) => VERSION + encrypt(current, Buffer.from(text, "utf8")).toString("base64url"),
		open: (sealed) => open(sealed).toString("utf8"),
		sealBytes: (bytes) => Buffer.concat([MAGIC, encrypt(current, bytes)]),
		openBytes: (sealed) => open(sealed),
		isCurrent(sealed) {
			try {
				decrypt(current, payloadOf(sealed));
				return true;
			} catch {
				return false;
			}
		},
	};
}
