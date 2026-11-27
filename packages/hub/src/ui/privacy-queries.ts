import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ErasureMode, ReporterExport, ReporterSearchResult, RetentionPreview } from "../shared/privacy.js";
import { api } from "./api.js";
import { saveFile } from "./download.js";
import { queryKeys } from "./query-client.js";

const audit = queryKeys.audit().slice(0, 1);

/** What the next retention run removes (`GET /privacy/retention/preview`, admin). */
export function useRetentionPreview() {
	return useQuery({
		queryKey: queryKeys.retentionPreview,
		queryFn: () => api.get<RetentionPreview>("/privacy/retention/preview"),
	});
}

/** Apply now (`POST /privacy/retention/run`): the job is queued; the preview and the audit are read again. */
export function useApplyRetention() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: () => api.post<object>("/privacy/retention/run"),
		onSuccess: () => {
			void client.invalidateQueries({ queryKey: queryKeys.retentionPreview });
			void client.invalidateQueries({ queryKey: audit });
		},
	});
}

/**
 * A reporter's reports (`POST /privacy/reporter/search`). A mutation, so the address stays in the body and the
 * component's state: never in a URL nor a query key of the cache.
 */
export function useReporterSearch() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (email: string) => api.post<ReporterSearchResult>("/privacy/reporter/search", { email }),
		onSuccess: () => void client.invalidateQueries({ queryKey: audit }),
	});
}

/** The reporter's ZIP (`POST /privacy/reporter/export`), saved by the browser. */
export function useReporterExport() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: ReporterExport) => api.postForBlob("/privacy/reporter/export", body),
		onSuccess: (zip) => {
			saveFile(zip, `fixthisplz-reporter-${new Date().toISOString().slice(0, 10)}.zip`);
			void client.invalidateQueries({ queryKey: audit });
		},
	});
}

/** Erases the chosen reports (`POST /privacy/reporter/erase`); every report answer is read again. */
export function useReporterErase() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (body: { email: string; reportIds: number[]; mode: ErasureMode }) =>
			api.post<{ erased: number }>("/privacy/reporter/erase", body),
		onSuccess: () => {
			for (const queryKey of [queryKeys.reports, queryKeys.retentionPreview, audit])
				void client.invalidateQueries({ queryKey });
		},
	});
}
