import type { HttpBindings } from "@hono/node-server";
import type { HubAuth } from "../auth/auth.js";

/** The session and user Better Auth found for the request's cookie. */
export type SignedIn = NonNullable<Awaited<ReturnType<HubAuth["api"]["getSession"]>>>;

/** The Hono environment of every route: Node's request bindings and the request's session, if any. */
export interface HubEnv {
	Bindings: HttpBindings;
	Variables: { signedIn: SignedIn | null };
}
