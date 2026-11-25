import { z } from "zod";
import { projectColors } from "./project-colors.js";

/** What a report's activity entry records (spec §5.1): its creation, a change of one field, or a note. */
export const reportActivityKinds = ["created", "status", "priority", "assignee", "note"] as const;

export type ReportActivityKind = (typeof reportActivityKinds)[number];

/** A hub-wide status (spec §5.2). A null label means the dashboard's own name for the key, in its language. */
export const statusSchema = z.object({
	key: z.string(),
	label: z.string().nullable(),
	color: z.enum(projectColors),
	position: z.number().int(),
	/** Reports in it count as done. */
	isDone: z.boolean(),
	/** `new` and `seen`: renamed and recoloured like the others, but never deleted or done (their keys drive triage). */
	isLocked: z.boolean(),
});

export type Status = z.infer<typeof statusSchema>;

/** A hub-wide priority (spec §5.2), lowest first; new reports take the default one. */
export const prioritySchema = z.object({
	key: z.string(),
	label: z.string().nullable(),
	color: z.enum(projectColors),
	position: z.number().int(),
	isDefault: z.boolean(),
});

export type Priority = z.infer<typeof prioritySchema>;

/** Someone a report of a project can be assigned to: whoever reads its reports. */
export const assigneeSchema = z.object({ id: z.string(), name: z.string() });

export type Assignee = z.infer<typeof assigneeSchema>;

/** A report as lists show it: its number in its project (`#12`), an excerpt of the description, the page. */
export const reportSummarySchema = z.object({
	id: z.number().int(),
	projectId: z.number().int(),
	number: z.number().int(),
	/** The description's first characters, ending with `…` when cut. */
	excerpt: z.string(),
	pageUrl: z.string(),
	status: z.string(),
	priority: z.string(),
	createdAt: z.string(),
	hasScreenshot: z.boolean(),
	assignee: assigneeSchema
		.nullable()
		.describe("Who the report is assigned to (the board's cards); null when unassigned or when that user is gone"),
});

export type ReportSummary = z.infer<typeof reportSummarySchema>;

/** A report in full, for its page. */
export const reportDetailSchema = z.object({
	id: z.number().int(),
	projectId: z.number().int(),
	number: z.number().int(),
	createdAt: z.string(),
	description: z.string(),
	pageUrl: z.string(),
	/** What the widget captured, as report.schema.json describes it; show it as text, never as HTML. */
	context: z.looseObject({}).describe("The report's context (report.schema.json)"),
	hasScreenshot: z.boolean(),
	/** The address the reporter left, decrypted; null when none, or when it no longer decrypts. */
	reporterEmail: z.string().nullable(),
	/** The reporter left an address that no longer decrypts: `FIXTHISPLZ_SECRET` changed since. */
	reporterEmailUnreadable: z.boolean(),
	status: z.string(),
	priority: z.string(),
	/** The user the report is assigned to; null when unassigned or when that user is gone. */
	assigneeId: z.string().nullable(),
	/** When the report first left `new`. */
	seenAt: z.string().nullable(),
	statusChangedAt: z.string().nullable(),
	/** When it reached a done status; null while it is not done. */
	doneAt: z.string().nullable(),
});

export type ReportDetail = z.infer<typeof reportDetailSchema>;

/** One entry of a report's history. */
export const reportActivityEntrySchema = z.object({
	id: z.number().int(),
	at: z.string(),
	kind: z.enum(reportActivityKinds),
	/** Who did it; null for the reporter (`created`) or a former member. */
	user: z.object({ id: z.string(), name: z.string() }).nullable(),
	fromValue: z.string().nullable(),
	toValue: z.string().nullable(),
	body: z.string().nullable(),
});

export type ReportActivityEntry = z.infer<typeof reportActivityEntrySchema>;
