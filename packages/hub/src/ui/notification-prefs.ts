import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationPrefs, NotificationPrefsUpdate } from "../shared/notifications.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";

/** The signed-in person's notification choices (`GET /me/notifications`), with whether e-mails are on. */
export function useNotificationPrefs() {
	return useQuery({
		queryKey: queryKeys.notificationPrefs,
		queryFn: () => api.get<NotificationPrefs>("/me/notifications"),
	});
}

/** What `PUT /me/notifications` sends for these choices: every one, each project with its own. */
function prefsUpdate(prefs: NotificationPrefs): NotificationPrefsUpdate {
	return {
		choices: prefs.choices,
		projects: prefs.projects.map(({ projectId, hub, email }) => ({ projectId, hub, email })),
	};
}

/**
 * Replaces the choices (`PUT /me/notifications`) with these: shown at once, put back when the hub refuses, then its
 * answer kept.
 */
export function useChangeNotificationPrefs() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (prefs: NotificationPrefs) => api.put<NotificationPrefs>("/me/notifications", prefsUpdate(prefs)),
		onMutate: async (prefs: NotificationPrefs) => {
			await client.cancelQueries({ queryKey: queryKeys.notificationPrefs });
			const before = client.getQueryData<NotificationPrefs>(queryKeys.notificationPrefs);
			client.setQueryData(queryKeys.notificationPrefs, prefs);
			return { before };
		},
		onError: (_error, _prefs, saved) => client.setQueryData(queryKeys.notificationPrefs, saved?.before),
		onSuccess: (answer) => client.setQueryData(queryKeys.notificationPrefs, answer),
	});
}
