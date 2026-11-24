import { generateId } from "better-auth";
import type { HubDatabase } from "../db/database.js";
import { account, user } from "../db/schema/index.js";
import type { HubAuth } from "./auth.js";

/** A new account's details, already validated; the password is hashed with `hashPassword()` beforehand. */
export interface NewAccount {
	name: string;
	email: string;
	role: "admin" | "member";
	passwordHash: string;
}

/** Hashes a password as Better Auth does (scrypt), so it can sign the person in afterwards. */
export async function hashPassword(auth: HubAuth, password: string): Promise<string> {
	return (await auth.$context).password.hash(password);
}

/**
 * Inserts a user and their password account, as Better Auth's sign-up would; answers the user's id. Call it inside
 * the transaction that checks the account may be created (better-sqlite3 nests `db.transaction()` as a savepoint).
 */
export function insertAccount(db: HubDatabase, { passwordHash, ...person }: NewAccount): string {
	const userId = generateId();
	db.insert(user)
		.values({ id: userId, ...person })
		.run();
	db.insert(account)
		.values({
			id: generateId(),
			accountId: userId,
			providerId: "credential",
			userId,
			password: passwordHash,
			updatedAt: new Date(),
		})
		.run();
	return userId;
}
