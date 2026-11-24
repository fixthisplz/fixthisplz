import { HTTPException } from "hono/http-exception";
import { type Actor, loadActor } from "../access.js";
import type { HubDatabase } from "../db/database.js";
import type { SignedIn } from "./env.js";

/**
 * The signed-in user as the access checks take them, read again for this request. Another request may have deleted
 * the user after this one's session was read; this one then answers as signed out (401 `hub_unauthenticated`).
 */
export function actorOf(db: HubDatabase, signedIn: SignedIn): Actor {
	const actor = loadActor(db, signedIn.user.id);
	if (!actor) throw new HTTPException(401, { message: "Sign in first." });
	return actor;
}
