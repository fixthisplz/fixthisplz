import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { JobEntry, JobList } from "../shared/jobs.js";
import { api } from "./api.js";
import { type JobViewFilters, jobsSearch } from "./jobs.js";
import { queryKeys } from "./query-client.js";

/**
 * The queue (`GET /jobs`, admin), 50 jobs a page newest first; the counters and the recurring jobs come with the first
 * page. Read again when the window gets the focus back.
 */
export function useJobs(filters: JobViewFilters) {
	return useInfiniteQuery({
		queryKey: queryKeys.jobs(filters),
		queryFn: ({ pageParam }) => {
			const search = jobsSearch(filters);
			const cursor = pageParam ? `${search ? "&" : "?"}cursor=${pageParam}` : "";
			return api.get<JobList>(`/jobs${search}${cursor}`);
		},
		initialPageParam: null as string | null,
		getNextPageParam: (page) => page.next,
		refetchOnWindowFocus: true,
	});
}

// After an action the queue is read again, and the delivery logs, whose rows follow their webhook jobs.
function useJobAction(action: "retry" | "cancel") {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (id: number) => api.post<{ job: JobEntry }>(`/jobs/${id}/${action}`),
		onSettled: (answer) => {
			void client.invalidateQueries({ queryKey: queryKeys.jobs().slice(0, 1) });
			if (answer?.job.kind === "webhook") {
				void client.invalidateQueries({ predicate: (query) => query.queryKey[2] === "webhooks" });
			}
		},
	});
}

/** Retry now (`POST /jobs/{id}/retry`): a dead job or a retry scheduled. */
export function useRetryJob() {
	return useJobAction("retry");
}

/** Cancel a pending job (`POST /jobs/{id}/cancel`). */
export function useCancelJob() {
	return useJobAction("cancel");
}
