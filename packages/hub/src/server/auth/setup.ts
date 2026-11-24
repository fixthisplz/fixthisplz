import { randomBytes } from "node:crypto";
import { generateId } from "better-auth";
import { count } from "drizzle-orm";
import type { HubDatabase } from "../db/database.js";
import { account, user } from "../db/schema/index.js";
import type { Log } from "../log.js";
import type { HubAuth } from "./auth.js";

/** Whether the hub has no user yet, so the first-run setup is open (spec §6.1). */
export function needsSetup(db: HubDatabase): boolean {
	return db.select({ users: count() }).from(user).get()?.users === 0;
}

/** A new setup code: 120 random bits, in groups easy to copy from a log. */
export function createSetupCode(): string {
	return (
		randomBytes(15)
			.toString("base64url")
			.match(/.{1,5}/g)
			?.join("-") ?? ""
	);
}

/** At start-up: draws the setup code and prints it once in the log when no user exists (spec §6.1). */
export function startSetup(db: HubDatabase, log: Log): string | undefined {
	if (!needsSetup(db)) return undefined;
	const code = createSetupCode();
	log({ level: "info", message: "no account yet: open the hub and enter this setup code", setupCode: code });
	return code;
}

/** The first admin's details, already validated. */
export interface FirstAdmin {
	name: string;
	email: string;
	password: string;
}

/**
 * Creates the first admin with a password account, as Better Auth's sign-up would. The check that no user exists and
 * the inserts run in one transaction, so two concurrent setups cannot both succeed. Answers false when a user exists.
 */
export async function createFirstAdmin(db: HubDatabase, auth: HubAuth, admin: FirstAdmin): Promise<boolean> {
	const context = await auth.$context;
	const password = await context.password.hash(admin.password);
	const userId = generateId();
	return db.transaction((tx) => {
		if (tx.select({ users: count() }).from(user).get()?.users !== 0) return false;
		tx.insert(user).values({ id: userId, name: admin.name, email: admin.email, role: "admin" }).run();
		tx.insert(account)
			.values({
				id: generateId(),
				accountId: userId,
				providerId: "credential",
				userId,
				password,
				updatedAt: new Date(),
			})
			.run();
		return true;
	});
}
