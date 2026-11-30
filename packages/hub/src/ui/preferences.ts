import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_PREFERENCES, type Preferences, type PreferencesPatch } from "../shared/account.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";

/** The signed-in person's dashboard options as read (`GET /me/preferences`), for the page that shows them. */
export function usePreferencesQuery() {
	return useQuery({
		queryKey: queryKeys.preferences,
		queryFn: () => api.get<Preferences>("/me/preferences"),
	});
}

/**
 * The options the dashboard behaves by: the defaults until the hub answers, and when it fails to, so that nothing
 * behaves otherwise than the person chose by accident.
 */
export function usePreferences(): Preferences {
	return usePreferencesQuery().data ?? DEFAULT_PREFERENCES;
}

/** Changes some options (`PATCH /me/preferences`): shown at once, put back when the hub refuses, then its answer kept. */
export function useChangePreferences() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (patch: PreferencesPatch) => api.patch<Preferences>("/me/preferences", patch),
		onMutate: async (patch: PreferencesPatch) => {
			await client.cancelQueries({ queryKey: queryKeys.preferences });
			const before = client.getQueryData<Preferences>(queryKeys.preferences);
			client.setQueryData<Preferences>(queryKeys.preferences, { ...(before ?? DEFAULT_PREFERENCES), ...patch });
			return { before };
		},
		onError: (_error, _patch, saved) =>
			client.setQueryData(queryKeys.preferences, saved?.before ?? DEFAULT_PREFERENCES),
		onSuccess: (answer, patch) => {
			client.setQueryData(queryKeys.preferences, answer);
			// The tips follow the person's switch at once.
			if ("showTips" in patch) void client.invalidateQueries({ queryKey: queryKeys.tips });
		},
	});
}
