import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api.js";
import type { InboxFilters } from "./inbox.js";
import type { ListFilters } from "./report-list.js";

/** The cache keys shared by several screens. */
export const queryKeys = {
	/** `Me`, or `null` when signed out. */
	me: ["me"],
	/** `{ needed }` from `GET /setup`. */
	setup: ["setup"],
	/** `GET /me/preferences`, the signed-in person's dashboard options. */
	preferences: ["preferences"],
	/** The profile's sign-in sessions. */
	sessions: ["sessions"],
	/** `GET /projects`; one project, its origins and its members sit under the same prefix. */
	projects: ["projects"],
	project: (id: number) => ["projects", id] as const,
	origins: (id: number) => ["projects", id, "origins"] as const,
	members: (id: number) => ["projects", id, "members"] as const,
	/** `GET /projects/{id}/assignees`, who can be given the project's reports. */
	assignees: (id: number) => ["projects", id, "assignees"] as const,
	/** `GET /projects/{id}/mentionable`, who a note on the project's reports can mention. */
	mentionable: (id: number) => ["projects", id, "mentionable"] as const,
	/** `GET /users`, the team page's people (admin). */
	team: ["team"],
	/** `GET /invitations`, the open invitations (admin). */
	invitations: ["invitations"],
	/** Every report answer: the inbox's and the list's pages, the unread count, one report; invalidate it after a triage. */
	reports: ["reports"],
	inbox: (filters: InboxFilters) => ["reports", "inbox", filters] as const,
	reportList: (filters: ListFilters) => ["reports", "list", filters] as const,
	/** `GET /reports/unread`, the rail's count. */
	unread: ["reports", "unread"],
	/** `GET /reports/{id}` and its history (`GET /reports/{id}/activity`). */
	report: (id: number) => ["reports", id] as const,
	reportActivity: (id: number) => ["reports", id, "activity"] as const,
	/** `GET /statuses` and `GET /priorities`, the hub's tracker settings. */
	statuses: ["statuses"],
	priorities: ["priorities"],
	/** `GET /invitations/accept/{token}`, what an invitation link offers. */
	invitation: (token: string) => ["invitation", token] as const,
} as const;

/** Retry network failures and server errors twice; a 4xx answer will not change by asking again. */
export function shouldRetry(failureCount: number, error: Error): boolean {
	if (error instanceof ApiError && error.status < 500) return false;
	return failureCount < 2;
}

/**
 * Signs the user out of the cache: `me` becomes `null`, so the routing guard shows the sign-in page, and every
 * other answer of this user is dropped. Not `clear()`: the guard's queries must stay in the cache it observes.
 */
export function forgetSignedInUser(client: QueryClient): void {
	client.setQueryData(queryKeys.me, null);
	const kept: unknown[] = [queryKeys.me[0], queryKeys.setup[0]];
	client.removeQueries({ predicate: ({ queryKey }) => !kept.includes(queryKey[0]) });
}

/**
 * A TanStack Query cache for the dashboard. Any request that finds the session ended (401: expired, or ended from
 * another browser) forgets the user (`forgetSignedInUser()`).
 */
export function createQueryClient(): QueryClient {
	const onError = (error: Error) => {
		if (error instanceof ApiError && error.status === 401) forgetSignedInUser(client);
	};
	const client: QueryClient = new QueryClient({
		queryCache: new QueryCache({ onError }),
		mutationCache: new MutationCache({ onError }),
		defaultOptions: { queries: { retry: shouldRetry } },
	});
	return client;
}

/** The dashboard's cache. */
export const queryClient = createQueryClient();
