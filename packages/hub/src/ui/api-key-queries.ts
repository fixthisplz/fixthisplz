import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CreatedApiKey, HubApiKey, NewApiKeyInput, OwnApiKeys } from "../shared/api-keys.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";

// A key made or revoked changes both lists and the audit.
function useKeysChanged() {
	const client = useQueryClient();
	return () => {
		for (const queryKey of [queryKeys.ownApiKeys, queryKeys.hubApiKeys, queryKeys.audit().slice(0, 1)]) {
			void client.invalidateQueries({ queryKey });
		}
	};
}

/** One's API keys and the limits a new one meets (`GET /me/keys`). */
export function useOwnApiKeys() {
	return useQuery({ queryKey: queryKeys.ownApiKeys, queryFn: () => api.get<OwnApiKeys>("/me/keys") });
}

/** Creates a key (`POST /me/keys`), answering its secret this once. */
export function useCreateApiKey() {
	const changed = useKeysChanged();
	return useMutation({
		mutationFn: (input: NewApiKeyInput) => api.post<CreatedApiKey>("/me/keys", input),
		onSuccess: changed,
	});
}

/** Revokes one of one's keys (`DELETE /me/keys/{id}`). */
export function useRevokeOwnApiKey() {
	const changed = useKeysChanged();
	return useMutation({ mutationFn: (id: number) => api.delete(`/me/keys/${id}`), onSuccess: changed });
}

/** Every key of the hub with its owner (`GET /api-keys`, admin). */
export function useHubApiKeys() {
	return useQuery({
		queryKey: queryKeys.hubApiKeys,
		queryFn: () => api.get<{ keys: HubApiKey[] }>("/api-keys"),
		select: (answer) => answer.keys,
	});
}

/** Revokes anyone's key (`DELETE /api-keys/{id}`, admin). */
export function useRevokeHubApiKey() {
	const changed = useKeysChanged();
	return useMutation({ mutationFn: (id: number) => api.delete(`/api-keys/${id}`), onSuccess: changed });
}
