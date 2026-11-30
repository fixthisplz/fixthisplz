import { z } from "zod";
import { webhookFormats } from "./webhooks.js";

/**
 * Where a job of the queue stands (spec §10.5): waiting for its first run or its turn, leased now, failed at least
 * once with a next attempt set, or failed for good (or cancelled). Done jobs are not listed.
 */
export const jobStates = ["pending", "running", "retrying", "dead"] as const;
export type JobState = (typeof jobStates)[number];

/** The kinds the Jobs view sorts jobs into: e-mails, webhook deliveries, events' fan-outs, the daily maintenance. */
export const jobKinds = ["email", "webhook", "event", "maintenance"] as const;
export type JobKindGroup = (typeof jobKinds)[number];

/**
 * What a maintenance job does: the daily maintenance, a secret rotation's reseal, the sealing of older screenshots,
 * the retention run at once, Back up now.
 */
export const maintenanceTasks = ["maintenance", "reseal", "sealScreenshots", "retention", "backup"] as const;

/** The e-mails a job sends, as `email.send` payloads name them. */
export const emailTemplates = [
	"invitation",
	"passwordChanged",
	"apiKeyCreated",
	"twoFactorDisabled",
	"passwordReset",
	"signInLink",
	"newReport",
	"assigned",
	"mentioned",
	"statusChanged",
] as const;

/**
 * What a job does, without any secret (spec §10.5): never an address, a URL, a token or a description. A name, a
 * project or a webhook that no longer exists is null.
 */
export const jobSummarySchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("email"),
		template: z.enum(emailTemplates),
		recipient: z.string().nullable().describe("The recipient's name; null for an invitation or a deleted account"),
	}),
	z.object({
		kind: z.literal("webhook"),
		format: z.enum(webhookFormats).nullable(),
		project: z.string().nullable(),
		event: z.string().nullable(),
	}),
	z.object({ kind: z.literal("event"), type: z.string(), project: z.string().nullable() }),
	z.object({
		kind: z.literal("maintenance"),
		task: z
			.enum(maintenanceTasks)
			.describe(
				"The daily maintenance, or a one-off task: the secret's reseal, the screenshots' sealing, the retention, a backup",
			),
	}),
]);
export type JobSummary = z.infer<typeof jobSummarySchema>;
export type MaintenanceTask = (typeof maintenanceTasks)[number];

/** One job of the Jobs view. */
export const jobEntrySchema = z.object({
	id: z.number().int(),
	kind: z.enum(jobKinds),
	state: z.enum(jobStates),
	summary: jobSummarySchema,
	attempts: z.number().int(),
	maxAttempts: z.number().int().describe("The current setting"),
	lastError: z.string().nullable(),
	nextAttemptAt: z.iso.datetime().nullable().describe("When it runs next; null while running or once dead"),
	createdAt: z.iso.datetime(),
	failedAt: z.iso.datetime().nullable(),
});
export type JobEntry = z.infer<typeof jobEntrySchema>;

/** A recurring job (the daily maintenance), shown apart with its next run. */
export const recurringJobSchema = z.object({
	id: z.number().int(),
	kind: z.enum(jobKinds),
	state: z.enum(jobStates),
	nextRunAt: z.iso.datetime(),
	lastError: z.string().nullable(),
});
export type RecurringJob = z.infer<typeof recurringJobSchema>;

/** `GET /jobs`: the counters per state (the kind filter applied), a page of jobs, the cursor of the next, the recurring jobs. */
export const jobListSchema = z.object({
	counts: z.object({ pending: z.number(), running: z.number(), retrying: z.number(), dead: z.number() }),
	jobs: z.array(jobEntrySchema),
	next: z.string().nullable(),
	recurring: z.array(recurringJobSchema),
});
export type JobList = z.infer<typeof jobListSchema>;

/** The Jobs view's filters, all optional. */
export const jobFiltersSchema = z.object({
	state: z.enum(jobStates).optional(),
	kind: z.enum(jobKinds).optional(),
	cursor: z
		.string()
		.regex(/^[1-9]\d{0,15}$/)
		.optional()
		.describe("The `next` of the previous page"),
});
export type JobFilters = z.infer<typeof jobFiltersSchema>;
