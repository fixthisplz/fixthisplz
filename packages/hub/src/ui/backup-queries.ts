import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BackupList } from "../shared/backups.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";

/** How often the list is read again while Back up now's backup is being written. */
const WAITING_MS = 2000;

const audit = queryKeys.audit().slice(0, 1);

/**
 * The backup files and where they stand (`GET /backups`, admin); while `waitingFor` names a backup, read again until
 * its run is the last one (written or failed), then the status behind the warning dot too.
 */
export function useBackups(waitingFor: string | null = null) {
	const client = useQueryClient();
	return useQuery({
		queryKey: queryKeys.backups,
		queryFn: async () => {
			const list = await api.get<BackupList>("/backups");
			if (waitingFor !== null && list.last?.name === waitingFor)
				void client.invalidateQueries({ queryKey: queryKeys.status });
			return list;
		},
		refetchInterval: (query) =>
			waitingFor !== null && query.state.data?.last?.name !== waitingFor ? WAITING_MS : false,
	});
}

// What a backup's change makes stale: the list, the status behind the warning dot, the audit.
function useBackupsChanged() {
	const client = useQueryClient();
	return () => {
		for (const queryKey of [queryKeys.backups, queryKeys.status, audit]) void client.invalidateQueries({ queryKey });
	};
}

/** Back up now (`POST /backups`): answers the name of the backup queued. */
export function useBackUpNow() {
	const changed = useBackupsChanged();
	return useMutation({ mutationFn: () => api.post<{ name: string }>("/backups"), onSuccess: changed });
}

/** Deletes a backup (`DELETE /backups/{name}`). */
export function useDeleteBackup() {
	const changed = useBackupsChanged();
	return useMutation({ mutationFn: (name: string) => api.delete(`/backups/${name}`), onSuccess: changed });
}
