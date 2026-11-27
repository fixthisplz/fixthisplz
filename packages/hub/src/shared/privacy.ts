import { z } from "zod";

/** What a retention run would remove now, by kind (Settings → Privacy, spec §11.2). */
export const retentionPreviewSchema = z.object({
	doneReports: z.number().int(),
	screenshots: z.number().int(),
	reporterEmails: z.number().int(),
	closedInvitations: z.number().int(),
	auditEntries: z.number().int(),
});
export type RetentionPreview = z.infer<typeof retentionPreviewSchema>;

/** The most reports one export or erasure takes. */
export const MAX_REPORTER_REPORTS = 1000;

// The address a reporter gave, as an admin types it: only ever in a POST body (spec §11.3).
const email = z.string().trim().min(3).max(254).pipe(z.email());

/** `POST /privacy/reporter/search`. */
export const reporterSearchSchema = z.object({ email });
export type ReporterSearch = z.infer<typeof reporterSearchSchema>;

/** One report a reporter request finds. */
export const reporterReportSchema = z.object({
	id: z.number().int(),
	projectId: z.number().int(),
	projectName: z.string(),
	number: z.number().int(),
	createdAt: z.iso.datetime(),
	status: z.object({
		key: z.string(),
		label: z.string().nullable().describe("Null: the dashboard's own name of the key"),
	}),
	hasScreenshot: z.boolean(),
	anonymised: z.boolean(),
});
export type ReporterReport = z.infer<typeof reporterReportSchema>;

/** The reports the address left, and those whose description mentions it (to tick one by one), newest first. */
export const reporterSearchResultSchema = z.object({
	reports: z.array(reporterReportSchema),
	mentioned: z.array(reporterReportSchema),
});
export type ReporterSearchResult = z.infer<typeof reporterSearchResultSchema>;

const reportIds = z.array(z.number().int().positive()).min(1).max(MAX_REPORTER_REPORTS);

/** `POST /privacy/reporter/export`: the reports chosen among those the search finds. */
export const reporterExportSchema = z.object({
	email,
	reportIds,
	includeNotes: z.boolean().default(false).describe("The team's notes, their authors shown as Team member"),
});
export type ReporterExport = z.input<typeof reporterExportSchema>;

/** Delete the reports as retention does, or keep them anonymised (spec §11.3). */
export const erasureModes = ["delete", "anonymise"] as const;
export type ErasureMode = (typeof erasureModes)[number];

/** `POST /privacy/reporter/erase`. */
export const reporterEraseSchema = z.object({ email, reportIds, mode: z.enum(erasureModes) });
export type ReporterErase = z.infer<typeof reporterEraseSchema>;

/** What an erasure did. */
export const erasureResultSchema = z.object({ erased: z.number().int() });
