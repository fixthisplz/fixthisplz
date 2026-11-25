import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	Assignee,
	Priority,
	ReportActivityEntry,
	ReportDetail,
	ReportSummary,
	Status,
} from "../shared/reports.js";
import { api } from "./api.js";
import { columnFilters, type ReportPages, withoutReport, withReport } from "./board.js";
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

/**
 * What a report write sends: mark it opened (`POST /seen`), or change its status, priority or assignee (`PATCH`;
 * `assigneeId: null` unassigns).
 */
export type ReportWrite = { seen: true } | { status: string } | { priority: string } | { assigneeId: string | null };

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

/** Adds an internal note to a report (`POST /reports/{id}/notes`), then has every report answer read again (its history). */
export function useAddNote(id: number) {
	const reportsChanged = useReportsChanged();
	return useMutation({
		mutationFn: (body: string) => api.post<ReportActivityEntry>(`/reports/${id}/notes`, { body }),
		onSuccess: reportsChanged,
	});
}

/**
 * Deletes a report (`DELETE /reports/{id}`): its own answers are dropped, so nothing asks for them again, then every
 * other report answer is read again. Leave the report's page in `onSuccess` of `mutate()`, before they are.
 */
export function useDeleteReport(id: number) {
	const client = useQueryClient();
	const reportsChanged = useReportsChanged();
	return useMutation({
		mutationFn: () => api.delete(`/reports/${id}`),
		onSuccess: () => {
			client.removeQueries({ queryKey: queryKeys.report(id) });
			reportsChanged();
		},
	});
}

/** What a bulk action does to every report it is given (`POST /reports/bulk`); `value: null` unassigns. */
export type BulkAction =
	| { action: "status" | "priority"; value: string }
	| { action: "assignee"; value: string | null }
	| { action: "delete" };

/**
 * Changes or deletes several reports in one request, all or none (`POST /reports/bulk`), then has every report answer
 * read again; the deleted reports' own answers are dropped, so nothing asks for them.
 */
export function useBulkReports() {
	const client = useQueryClient();
	const reportsChanged = useReportsChanged();
	return useMutation({
		mutationFn: (bulk: BulkAction & { ids: number[] }) => api.post<void>("/reports/bulk", bulk),
		onSuccess: (_, bulk) => {
			if (bulk.action === "delete") {
				for (const id of bulk.ids) client.removeQueries({ queryKey: queryKeys.report(id) });
			}
			reportsChanged();
		},
	});
}

/** Who can be assigned each project's reports (one list per id, in order), or undefined until every list arrives. */
export function useAssignees(projectIds: number[]): Assignee[][] | undefined {
	return useQueries({
		queries: projectIds.map((id) => ({
			queryKey: queryKeys.assignees(id),
			queryFn: () => api.get<{ assignees: Assignee[] }>(`/projects/${id}/assignees`),
			select: (answer: { assignees: Assignee[] }) => answer.assignees,
		})),
		combine: (results) => {
			const lists = results.flatMap((result) => (result.data ? [result.data] : []));
			return lists.length === results.length ? lists : undefined;
		},
	});
}

/** A board move: the card as shown, and the status it is dropped on. */
export interface ReportMove {
	report: ReportSummary;
	to: string;
}

/**
 * Moves a card between two columns of the board (`filters`) at once, then changes its status (`PATCH`); a refusal puts
 * both columns back as they were. Either way, every report answer is read again afterwards.
 */
export function useMoveReport(filters: ListFilters) {
	const client = useQueryClient();
	const reportsChanged = useReportsChanged();
	return useMutation({
		mutationFn: ({ report, to }: ReportMove) => api.patch<ReportDetail>(`/reports/${report.id}`, { status: to }),
		onMutate: async ({ report, to }: ReportMove) => {
			const from = queryKeys.reportList(columnFilters(filters, report.status));
			const into = queryKeys.reportList(columnFilters(filters, to));
			await Promise.all([client.cancelQueries({ queryKey: from }), client.cancelQueries({ queryKey: into })]);
			const before = [client.getQueryData<ReportPages>(from), client.getQueryData<ReportPages>(into)] as const;
			client.setQueryData<ReportPages>(from, (data) => withoutReport(data, report.id));
			client.setQueryData<ReportPages>(into, (data) => withReport(data, { ...report, status: to }));
			return { from, into, before };
		},
		onError: (_error, _move, saved) => {
			if (!saved) return;
			client.setQueryData(saved.from, saved.before[0]);
			client.setQueryData(saved.into, saved.before[1]);
		},
		onSuccess: (detail, { report }) => client.setQueryData(queryKeys.report(report.id), detail),
		onSettled: reportsChanged,
	});
}
