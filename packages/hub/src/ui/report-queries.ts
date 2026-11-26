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
import { columnFilters, previousCard, type ReportPages, reorderedColumn, withoutReport, withReport } from "./board.js";
import { type InboxFilters, inboxReportsPath } from "./inbox.js";
import type { MentionPerson } from "./mentions.js";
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

/** A note as the hub takes it: its text, and the ids of the people it mentions. */
export interface NoteWrite {
	body: string;
	mentions: string[];
}

/** Adds an internal note to a report (`POST /reports/{id}/notes`), then has every report answer read again (its history). */
export function useAddNote(id: number) {
	const reportsChanged = useReportsChanged();
	return useMutation({
		mutationFn: (note: NoteWrite) => api.post<ReportActivityEntry>(`/reports/${id}/notes`, note),
		onSuccess: reportsChanged,
	});
}

/** Replaces one's own note on a report (`PATCH /reports/{id}/notes/{noteId}`), then has every report answer read again. */
export function useEditNote(id: number) {
	const reportsChanged = useReportsChanged();
	return useMutation({
		mutationFn: ({ noteId, ...note }: NoteWrite & { noteId: number }) =>
			api.patch<ReportActivityEntry>(`/reports/${id}/notes/${noteId}`, note),
		onSuccess: reportsChanged,
	});
}

/** Deletes a note of a report (`DELETE /reports/{id}/notes/{noteId}`), then has every report answer read again. */
export function useDeleteNote(id: number) {
	const reportsChanged = useReportsChanged();
	return useMutation({
		mutationFn: (noteId: number) => api.delete(`/reports/${id}/notes/${noteId}`),
		onSuccess: reportsChanged,
	});
}

/** Who a note on a project's reports can mention (reports: write): whoever reads them, admins first. */
export function useMentionable(projectId: number) {
	return useQuery({
		queryKey: queryKeys.mentionable(projectId),
		queryFn: () => api.get<{ people: MentionPerson[] }>(`/projects/${projectId}/mentionable`),
		select: (answer) => answer.people,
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

/** A board move: the card as shown, the status it is dropped on, and the card it goes right after (null: the top). */
export interface ReportMove {
	report: ReportSummary;
	to: string;
	after: number | null;
}

/** The board's moves and reorders, so that each knows whether another one is still waiting for the hub. */
const BOARD_MOVES = ["board-move"] as const;

/**
 * Reads every report answer again once the last board move has its answer: reading them while another is waiting
 * would show the hub's columns from before it, the card flickering back then forward.
 */
function useBoardSettled() {
	const client = useQueryClient();
	const reportsChanged = useReportsChanged();
	// The settling move still counts among the running ones here.
	return () => {
		if (client.isMutating({ mutationKey: BOARD_MOVES }) === 1) reportsChanged();
	};
}

/**
 * Moves a card between two columns of the board (`filters`) at once, to its place there, then changes its status and
 * place in one request (`PUT /reports/{id}/position` with the status); a refusal takes the card out of the new column
 * and puts it back after the card it followed, without touching the other cards (another move may be under way).
 * Every report answer is read again once no board move is waiting any more (the open report among them).
 */
export function useMoveReport(filters: ListFilters) {
	const client = useQueryClient();
	const settled = useBoardSettled();
	return useMutation({
		mutationKey: BOARD_MOVES,
		mutationFn: ({ report, to, after }: ReportMove) => api.put(`/reports/${report.id}/position`, { status: to, after }),
		onMutate: async ({ report, to, after }: ReportMove) => {
			const from = queryKeys.reportList(columnFilters(filters, report.status));
			const into = queryKeys.reportList(columnFilters(filters, to));
			await Promise.all([client.cancelQueries({ queryKey: from }), client.cancelQueries({ queryKey: into })]);
			const previous = previousCard(client.getQueryData<ReportPages>(from), report.id);
			client.setQueryData<ReportPages>(from, (data) => withoutReport(data, report.id));
			client.setQueryData<ReportPages>(into, (data) => withReport(data, { ...report, status: to }, after));
			return { from, into, previous };
		},
		onError: (_error, { report }, saved) => {
			if (!saved) return;
			client.setQueryData<ReportPages>(saved.into, (data) => withoutReport(data, report.id));
			client.setQueryData<ReportPages>(saved.from, (data) =>
				withReport(withoutReport(data, report.id), report, saved.previous),
			);
		},
		onSettled: settled,
	});
}

/** A card's new place in its own board column: right after the card `after`, or at the top (null). */
export interface ReportReorder {
	report: ReportSummary;
	after: number | null;
}

/**
 * Moves a card within its column of the board (`filters`) at once, then saves its place (`PUT /reports/{id}/position`);
 * a refusal puts the card back after the card it followed, if it is still in that column (a move may have taken it
 * away meanwhile). Every report answer is read again once no board move is waiting any more.
 */
export function useReorderReport(filters: ListFilters) {
	const client = useQueryClient();
	const settled = useBoardSettled();
	return useMutation({
		mutationKey: BOARD_MOVES,
		mutationFn: ({ report, after }: ReportReorder) => api.put(`/reports/${report.id}/position`, { after }),
		onMutate: async ({ report, after }: ReportReorder) => {
			const column = queryKeys.reportList(columnFilters(filters, report.status));
			await client.cancelQueries({ queryKey: column });
			const previous = previousCard(client.getQueryData<ReportPages>(column), report.id);
			client.setQueryData<ReportPages>(column, (data) => reorderedColumn(data, report.id, after));
			return { column, previous };
		},
		onError: (_error, { report }, saved) => {
			if (saved)
				client.setQueryData<ReportPages>(saved.column, (data) => reorderedColumn(data, report.id, saved.previous));
		},
		onSettled: settled,
	});
}
