import { useInfiniteQuery } from "@tanstack/react-query";
import type { AuditPage } from "../shared/audit.js";
import { api } from "./api.js";
import { type AuditViewFilters, auditApiQuery } from "./audit.js";
import { queryKeys } from "./query-client.js";

/** Settings → Audit (`GET /audit`, admin), 50 entries a page newest first; read again when the window gets the focus. */
export function useAudit(filters: AuditViewFilters) {
	return useInfiniteQuery({
		queryKey: queryKeys.audit(filters),
		queryFn: ({ pageParam }) => {
			const query = auditApiQuery(filters);
			if (pageParam) query.set("cursor", pageParam);
			const search = query.toString();
			return api.get<AuditPage>(`/audit${search ? `?${search}` : ""}`);
		},
		initialPageParam: null as string | null,
		getNextPageParam: (page) => page.next,
		refetchOnWindowFocus: true,
	});
}
