import { z } from "zod";
import { projectColors } from "./project-colors.js";

/** What a bell notification is about (spec §10.2). */
export const hubNotificationKinds = ["assigned", "mentioned", "new_report", "status_changed"] as const;

export type HubNotificationKind = (typeof hubNotificationKinds)[number];

const trackerEntry = z.object({ key: z.string(), label: z.string().nullable() });

/**
 * What a notification keeps as it was when it happened (`notifications.data_json`): its reports, and for a status
 * change the status they moved to (`label` null: the dashboard's own name of its key). Never a description.
 */
export interface HubNotificationData {
	reports: { id: number; number: number }[];
	status?: z.infer<typeof trackerEntry>;
}

/**
 * One notification of the bell as `GET /notifications` answers it: who caused it by their current name (null: a former
 * member), its project, its reports that still exist (at least one), and the status of a status change.
 */
export const hubNotificationSchema = z.object({
	id: z.number().int(),
	kind: z.enum(hubNotificationKinds),
	createdAt: z.iso.datetime(),
	readAt: z.iso.datetime().nullable(),
	actor: z.object({ id: z.string(), name: z.string() }).nullable(),
	project: z.object({ id: z.number().int(), name: z.string(), color: z.enum(projectColors) }),
	reports: z.array(z.object({ id: z.number().int(), number: z.number().int() })).min(1),
	status: trackerEntry.nullable().describe("The status a status change moved the reports to; null for other kinds"),
});

export type HubNotification = z.infer<typeof hubNotificationSchema>;

/** A page of the bell, newest first: `next` the cursor of the next page (null on the last), `unread` the count. */
export const hubNotificationPageSchema = z.object({
	notifications: z.array(hubNotificationSchema),
	next: z.string().nullable(),
	unread: z.number().int(),
});

export type HubNotificationPage = z.infer<typeof hubNotificationPageSchema>;
