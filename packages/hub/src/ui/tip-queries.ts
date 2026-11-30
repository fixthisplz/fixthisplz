import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TipId, Tips } from "../shared/tips.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";

/** One's tips (`GET /me/tips`): whether any is shown, and the ones one hid. */
export function useTips() {
	return useQuery({ queryKey: queryKeys.tips, queryFn: () => api.get<Tips>("/me/tips") });
}

/** Hides one tip for oneself (`POST /me/tips/{id}/dismiss`), at once on screen. */
export function useDismissTip() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (tip: TipId) => api.post(`/me/tips/${tip}/dismiss`),
		onMutate: (tip) =>
			client.setQueryData<Tips>(queryKeys.tips, (tips) => tips && { ...tips, dismissed: [...tips.dismissed, tip] }),
	});
}

/** Shows every tip one hid again (`DELETE /me/tips`). */
export function useShowTipsAgain() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: () => api.delete("/me/tips"),
		onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.tips }),
	});
}
