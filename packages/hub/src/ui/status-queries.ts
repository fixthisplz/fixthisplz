import { useQuery } from "@tanstack/react-query";
import { type HubStatus, needsAttention } from "../shared/status.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";
import { useMe } from "./session.js";

/**
 * Whether Settings shows its warning dot (spec §9): for an admin, `GET /status` read at the bell's refresh interval
 * says the free space is low or the last backup failed. Never asked for a member.
 */
export function useNeedsAttention(): boolean {
	const me = useMe();
	const status = useQuery({
		queryKey: queryKeys.status,
		queryFn: () => api.get<HubStatus>("/status"),
		enabled: me.user.role === "admin",
		refetchInterval: me.hub.notificationRefreshSeconds * 1000,
	});
	return status.data ? needsAttention(status.data) : false;
}
