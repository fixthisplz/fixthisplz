import type { HttpBindings } from "@hono/node-server";

/** The session a caller signed in with: its id and the token its CSRF token derives from. */
export interface CallerSession {
	id: string;
	token: string;
}

/** The personal API key a caller sent (spec §6.5); never its secret. */
export interface CallerKey {
	id: number;
	name: string;
	prefix: string;
	readOnly: boolean;
}

/** Who sends the request: the person, with the session cookie they signed in with or the API key they sent. */
export interface Caller {
	user: { id: string; name: string; email: string; role: string };
	session: CallerSession | null;
	key: CallerKey | null;
}

/** The Hono environment of every route: Node's request bindings and the request's caller, if any. */
export interface HubEnv {
	Bindings: HttpBindings;
	Variables: { caller: Caller | null };
}
