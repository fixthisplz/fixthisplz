import { createHash } from "node:crypto";
import type { HubDatabase } from "../db/database.js";
import type { Log } from "../log.js";
import { readPasswordSettings } from "../settings.js";

/** How the hub calls an outside service: the global `fetch` in the hub, a fake in the tests (`rangeService()`). */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The breached-password list's range API: it answers every hash suffix that shares the 5 characters sent. */
export const PWNED_RANGE_URL = "https://api.pwnedpasswords.com/range/";

/** The refusal of a breached password, the same wherever a password is chosen. */
export const BREACHED_PASSWORD_MESSAGE =
	"This password appeared in a known data breach, so others may try it. Choose another one.";

/**
 * Whether the password is on the breached-password list, asked with k-anonymity (spec §6.2): only the first 5 hex
 * characters of its SHA-1 leave the hub, with `Add-Padding`; the suffixes answered are compared here, the padding
 * lines (count 0) ignored. Throws when the service answers an error or not within `timeoutMs`.
 */
export async function isBreached(password: string, fetch: Fetch, timeoutMs: number): Promise<boolean> {
	const hash = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
	const answer = await fetch(`${PWNED_RANGE_URL}${hash.slice(0, 5)}`, {
		headers: { "add-padding": "true" },
		signal: AbortSignal.timeout(timeoutMs),
	});
	if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
	const suffix = hash.slice(5);
	return (await answer.text()).split("\n").some((line) => {
		const [found, count] = line.trim().split(":");
		return found === suffix && Number(count) > 0;
	});
}

/**
 * Whether a password being chosen must be refused: only while an admin turned the check on. When the service fails
 * or times out, the password is accepted and a warning logged, without any of its data.
 */
export async function passwordBreached(
	{ db, log, fetchOutside }: { db: HubDatabase; log: Log; fetchOutside: Fetch },
	password: string,
): Promise<boolean> {
	const { breachedCheck, breachedTimeoutSeconds } = readPasswordSettings(db);
	if (!breachedCheck) return false;
	try {
		return await isBreached(password, fetchOutside, breachedTimeoutSeconds * 1000);
	} catch (error) {
		const timedOut = error instanceof Error && error.name === "TimeoutError";
		const reason = timedOut ? "timed out" : error instanceof Error ? error.message : "unknown";
		log({ level: "warn", message: "breached-password check failed", reason });
		return false;
	}
}
