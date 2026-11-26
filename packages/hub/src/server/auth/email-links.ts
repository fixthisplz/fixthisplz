import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { LinkKind } from "../../shared/email-links.js";
import type { Sealer } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { user } from "../db/schema/index.js";
import { WindowLimit } from "../ingest/rate-limit.js";
import { enqueue } from "../jobs/queue.js";
import type { Poke } from "../jobs/worker.js";
import type { Mailers } from "../notify/mailer.js";
import type { HubAuth } from "./auth.js";

const WINDOW_MS = 15 * 60_000;

/**
 * The limits on asking for e-mailed links (spec §6.2), shared by both kinds, in memory only: 3 per address asked for
 * (keyed by `linkAddressKey()`; beyond, nothing is sent but the answer stays the same) and 10 per client address
 * (beyond, `429`) within 15 minutes.
 */
export interface LinkLimits {
	perEmail: WindowLimit;
	perClient: WindowLimit;
}

export function createLinkLimits(): LinkLimits {
	return { perEmail: new WindowLimit(3, WINDOW_MS), perClient: new WindowLimit(10, WINDOW_MS) };
}

/** The key of an address asked for in `LinkLimits.perEmail`: its SHA-256, so the memory holds no address. */
export function linkAddressKey(email: string): string {
	return createHash("sha256").update(email.toLowerCase()).digest("base64url");
}

/** What queueing a link's e-mail needs. */
export interface LinkEmailDeps {
	db: HubDatabase;
	jobSealer: Sealer;
	mailers: Mailers;
	queue: Poke;
}

/**
 * Queues the e-mail of a link Better Auth just issued (its `sendLink`), the token sealed and the time it was issued
 * kept, then pokes the worker; nothing for an address without an account, or while e-mail is off.
 */
export function queueLinkEmail(
	{ db, jobSealer, mailers, queue }: LinkEmailDeps,
	kind: LinkKind,
	email: string,
	token: string,
	now = new Date(),
): void {
	if (!mailers.current()) return;
	const person = db.select({ id: user.id }).from(user).where(eq(user.email, email.toLowerCase())).get();
	if (!person) return;
	const payload = {
		template: kind,
		userId: person.id,
		sealedToken: jobSealer.seal(token),
		issuedAt: now.toISOString(),
	};
	db.transaction((tx) => enqueue(tx, { kind: "email.send", payload }));
	queue.poke();
}

// How Better Auth 1.7 names each link's verification row (stored hashed: `verification.storeIdentifier`).
const IDENTIFIERS: Record<LinkKind, (token: string) => string> = {
	passwordReset: (token) => `reset-password:${token}`,
	signInLink: (token) => `magic-link:${token}`,
};

/**
 * The stored value of a link that still works with the lifetime set now (`authLinkMinutes`, counted from when it was
 * issued): the user's id for a password reset, Better Auth's JSON record for a sign-in link. A link older than that is
 * deleted; undefined for it and for an unknown, used or expired one. Better Auth then checks and consumes it.
 */
export async function freshLink(
	auth: HubAuth,
	kind: LinkKind,
	token: string,
	minutes: number,
	now = new Date(),
): Promise<string | undefined> {
	const { internalAdapter } = await auth.$context;
	const identifier = IDENTIFIERS[kind](token);
	const row = await internalAdapter.findVerificationValue(identifier);
	if (!row) return undefined;
	if (now.getTime() - row.createdAt.getTime() > minutes * 60_000) {
		await internalAdapter.deleteVerificationByIdentifier(identifier);
		return undefined;
	}
	return row.value;
}
