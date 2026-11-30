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
	/** `{ emailLinks }` from `GET /sign-in/options`. */
	signInOptions: ["signInOptions"],
	/** `GET /me/preferences`, the signed-in person's dashboard options. */
	preferences: ["preferences"],
	/** `GET /me/notifications`, the signed-in person's notification choices. */
	notificationPrefs: ["notificationPrefs"],
	/** The bell: its unread count and its pages, all under the prefix `["bell"]`. */
	bell: ["bell"],
	bellUnread: ["bell", "unread"],
	bellList: (unread: boolean) => ["bell", "list", { unread }] as const,
	/** `GET /me/tips`, whether one sees the tips and the ones one hid. */
	tips: ["tips"],
	/** `GET /me/two-factor`, one's two-factor and the recovery codes left. */
	twoFactor: ["twoFactor"],
	/** The profile's sign-in sessions. */
	sessions: ["sessions"],
	/** `GET /me/keys`, one's API keys and the limits a new one meets. */
	ownApiKeys: ["apiKeys"],
	/** `GET /api-keys`, every API key of the hub (admin). */
	hubApiKeys: ["settings", "apiKeys"],
	/** `GET /settings/security`, the two-factor values and the API key limits (admin). */
	securitySettings: ["settings", "security"],
	/** `GET /projects`; one project, its origins and its members sit under the same prefix. */
	projects: ["projects"],
	project: (id: number) => ["projects", id] as const,
	origins: (id: number) => ["projects", id, "origins"] as const,
	members: (id: number) => ["projects", id, "members"] as const,
	/** `GET /projects/{id}/assignees`, who can be given the project's reports. */
	assignees: (id: number) => ["projects", id, "assignees"] as const,
	/** `GET /projects/{id}/mentionable`, who a note on the project's reports can mention. */
	mentionable: (id: number) => ["projects", id, "mentionable"] as const,
	/** `GET /projects/{id}/webhooks`; one webhook and its delivery log sit under the same prefix. */
	webhooks: (id: number) => ["projects", id, "webhooks"] as const,
	webhook: (id: number, webhookId: number) => ["projects", id, "webhooks", webhookId] as const,
	deliveries: (id: number, webhookId: number) => ["projects", id, "webhooks", webhookId, "deliveries"] as const,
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
	/** `GET /settings/general`, the hub's name and other basics (admin). */
	generalSettings: ["settings", "general"],
	/** `GET /settings/delivery`, the queue, e-mail and webhook values (admin). */
	deliverySettings: ["settings", "delivery"],
	/** `GET /settings/privacy`, the retention values (admin). */
	privacySettings: ["settings", "privacy"],
	/** `GET /settings/passwords`, the breached-password check (admin). */
	passwordSettings: ["settings", "passwords"],
	/** `GET /privacy/retention/preview`, what the next retention run removes (admin). */
	retentionPreview: ["privacy", "retention"],
	/** `GET /settings/backups`, the daily backup and the copies kept (admin). */
	backupSettings: ["settings", "backups"],
	/** `GET /backups`, the backup files and where they stand (admin). */
	backups: ["backups"],
	/** `GET /status`, the soft signals behind the warning dot (admin). */
	status: ["status"],
	/** `GET /audit` with Settings → Audit's filters (admin); every filter under the prefix `["audit"]`. */
	audit: (filters: object = {}) => ["audit", filters] as const,
	/** `GET /settings/email`, e-mail delivery and its mail server (admin). */
	emailStatus: ["settings", "email"],
	/** `GET /jobs` with the Jobs view's filters (admin); every filter under the prefix `["jobs"]`. */
	jobs: (filters: object = {}) => ["jobs", filters] as const,
	/** `GET /openapi.json`, what the API reference shows. */
	apiDocument: ["apiDocument"],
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
