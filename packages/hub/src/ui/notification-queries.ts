import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { HubNotificationPage } from "../shared/hub-notifications.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";
import { useMe } from "./session.js";

type Unread = { count: number };

/**
 * The bell's unread count (`GET /notifications/unread`), asked again every refresh interval of Settings → General while
 * the page is visible (spec §10.2). A new count makes the bell's lists read again.
 */
export function useUnreadNotifications() {
	const client = useQueryClient();
	const seconds = useMe().hub.notificationRefreshSeconds;
	return useQuery({
		queryKey: queryKeys.bellUnread,
		queryFn: async () => {
			const answer = await api.get<Unread>("/notifications/unread");
			const before = client.getQueryData<Unread>(queryKeys.bellUnread);
			if (before && before.count !== answer.count) {
				await client.invalidateQueries({ queryKey: [...queryKeys.bell, "list"] });
			}
			return answer;
		},
		select: (answer) => answer.count,
		refetchInterval: seconds * 1000,
	});
}

/** One's notifications (`GET /notifications`), newest first, page after page; `unread` keeps the unread ones. */
export function useHubNotifications({ unread }: { unread: boolean }) {
	return useInfiniteQuery({
		queryKey: queryKeys.bellList(unread),
		queryFn: ({ pageParam }) => {
			const search = new URLSearchParams(unread ? { unread: "true" } : {});
			if (pageParam !== null) search.set("cursor", pageParam);
			const query = search.toString();
			return api.get<HubNotificationPage>(`/notifications${query ? `?${query}` : ""}`);
		},
		initialPageParam: null as string | null,
		getNextPageParam: (page) => page.next,
		select: (answer) => answer.pages.flatMap((page) => page.notifications),
	});
}

/** Marks one notification read (`POST /notifications/{id}/read`), then reads the bell again. */
export function useMarkNotificationRead() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (id: number) => api.post(`/notifications/${id}/read`),
		onSettled: () => client.invalidateQueries({ queryKey: queryKeys.bell }),
	});
}

/** Marks every notification read (`POST /notifications/read-all`), then reads the bell again. */
export function useMarkAllNotificationsRead() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: () => api.post("/notifications/read-all"),
		onSettled: () => client.invalidateQueries({ queryKey: queryKeys.bell }),
	});
}
