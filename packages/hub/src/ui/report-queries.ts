import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Priority, ReportActivityEntry, ReportDetail, ReportSummary, Status } from "../shared/reports.js";
import { api } from "./api.js";
import { type InboxFilters, inboxReportsPath } from "./inbox.js";
import { queryKeys } from "./query-client.js";
import { type ListFilters, listReportsPath } from "./report-list.js";

/** How often the inbox, the list and the rail's count look for new reports, besides when the window gets the focus again. */
export const REPORTS_REFRESH_MS = 60_000;

type ReportsPage = { reports: ReportSummary[]; nextCursor: string | null };

/** A list of reports read a page of 50 at a time from `pathOf(cursor)`, refreshed every minute. */
function useReportPages(queryKey: readonly unknown[], pathOf: (cursor: string | null) => string) {
	return useInfiniteQuery({
		queryKey,
		queryFn: ({ pageParam }) => api.get<ReportsPage>(pathOf(pageParam)),
		initialPageParam: null as string | null,
		getNextPageParam: (page) => page.nextCursor,
		select: (answer) => answer.pages.flatMap((page) => page.reports),
		refetchInterval: REPORTS_REFRESH_MS,
	});
}

/** The reports to triage (`new`, `seen`) that the filters keep, newest first. */
export function useInboxReports(filters: InboxFilters) {
	return useReportPages(queryKeys.inbox(filters), (cursor) => inboxReportsPath(filters, cursor));
}

/** Every report the user reads that the list's filters keep, in the order they ask for. */
export function useListReports(filters: ListFilters) {
	return useReportPages(queryKeys.reportList(filters), (cursor) => listReportsPath(filters, cursor));
}

/** How many `new` reports the user can read, refreshed every minute: the rail's badge. */
export function useUnreadCount() {
	return useQuery({
		queryKey: queryKeys.unread,
		queryFn: () => api.get<{ count: number }>("/reports/unread"),
		select: (answer) => answer.count,
		refetchInterval: REPORTS_REFRESH_MS,
	});
}

/** The hub's statuses in board order. */
export function useStatuses() {
	return useQuery({
		queryKey: queryKeys.statuses,
		queryFn: () => api.get<{ statuses: Status[] }>("/statuses"),
		select: (answer) => answer.statuses,
	});
}

/** The hub's priorities, lowest first. */
export function usePriorities() {
	return useQuery({
		queryKey: queryKeys.priorities,
		queryFn: () => api.get<{ priorities: Priority[] }>("/priorities"),
		select: (answer) => answer.priorities,
	});
}

/** Has every report answer read again (the inbox, the rail's count, the reports open): call it after any triage. */
export function useReportsChanged() {
	const client = useQueryClient();
	return (): void => {
		void client.invalidateQueries({ queryKey: queryKeys.reports });
	};
}

/** One report in full; reading it does not mark it seen (`useReportWrite()` does). */
export function useReport(id: number) {
	return useQuery({ queryKey: queryKeys.report(id), queryFn: () => api.get<ReportDetail>(`/reports/${id}`) });
}

/** A report's history, oldest first. */
export function useReportActivity(id: number) {
	return useQuery({
		queryKey: queryKeys.reportActivity(id),
		queryFn: () => api.get<{ activity: ReportActivityEntry[] }>(`/reports/${id}/activity`),
		select: (answer) => answer.activity,
	});
}

/** What a report write sends: mark it opened (`POST /seen`), or change its status or priority (`PATCH`). */
export type ReportWrite = { seen: true } | { status: string } | { priority: string };

/**
 * Writes to one report and stores the report the hub answers, then has every report answer read again (the inbox,
 * the rail's count, the history).
 */
export function useReportWrite(id: number) {
	const client = useQueryClient();
	const reportsChanged = useReportsChanged();
	return useMutation({
		mutationFn: (write: ReportWrite) =>
			"seen" in write
				? api.post<ReportDetail>(`/reports/${id}/seen`)
				: api.patch<ReportDetail>(`/reports/${id}`, write),
		onSuccess: (report) => {
			client.setQueryData(queryKeys.report(id), report);
			reportsChanged();
		},
	});
}
