import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Me } from "../shared/account.js";
import { type ApiClient, ApiError, api } from "./api.js";
import { forgetSignedInUser, queryKeys } from "./query-client.js";

/** Where the invitation links lead: `invitationLink()` on the server builds `<FIXTHISPLZ_URL>/invitations/<token>`. */
export const INVITATION_PATH = "/invitations/";

/** What the routing guard knows about the visitor. */
export interface GuardState {
	/** The hub has no user yet (spec §6.1). */
	setupNeeded: boolean;
	signedIn: boolean;
}

/**
 * Where a visitor of `pathname` must go instead, or `null` to stay: everything leads to `/setup` while the hub needs
 * its first admin, to `/sign-in` when signed out, and the public pages lead to `/` once signed in. An invitation link
 * stays open either way: accepting it signs in as the invited person.
 */
export function guardTarget(pathname: string, { setupNeeded, signedIn }: GuardState): string | null {
	if (setupNeeded) return pathname === "/setup" ? null : "/setup";
	if (pathname.startsWith(INVITATION_PATH)) return null;
	if (pathname === "/setup") return signedIn ? "/" : "/sign-in";
	if (pathname === "/sign-in") return signedIn ? "/" : null;
	return signedIn ? null : "/sign-in";
}

/** The signed-in user, or `null` when signed out; the client's next writes carry their CSRF token. */
export async function fetchMe(client: ApiClient): Promise<Me | null> {
	try {
		const me = await client.get<Me>("/me");
		client.setCsrfToken(me.csrfToken);
		return me;
	} catch (error) {
		if (!(error instanceof ApiError) || error.status !== 401) throw error;
		client.setCsrfToken(null);
		return null;
	}
}

// The user only changes through the session actions below, or a 401 (query-client.ts): never refetched on its own.
const meQuery = { queryKey: queryKeys.me, queryFn: () => fetchMe(api), staleTime: Number.POSITIVE_INFINITY };

/** The session as the routing guard reads it: `GET /setup` and `GET /me`, asked together. */
export function useSessionQueries() {
	const setup = useQuery({ queryKey: queryKeys.setup, queryFn: () => api.get<{ needed: boolean }>("/setup") });
	return { setup, me: useQuery(meQuery) };
}

/** The signed-in user, in a page the routing guard only shows when signed in. */
export function useMe(): Me {
	const { data } = useQuery(meQuery);
	if (!data) throw new Error("useMe() is only for signed-in pages");
	return data;
}

/** Ways to change the session the whole dashboard sees. */
export function useSessionActions() {
	const client = useQueryClient();
	return {
		/** After setup, sign-in or a password change: the answer is the new session. */
		signedInAs(me: Me): void {
			api.setCsrfToken(me.csrfToken);
			client.setQueryData(queryKeys.setup, { needed: false });
			client.setQueryData(queryKeys.me, me);
		},
		/** After sign-out: the routing guard shows the sign-in page. */
		signedOut(): void {
			api.setCsrfToken(null);
			forgetSignedInUser(client);
		},
	};
}
