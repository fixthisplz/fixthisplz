import { z } from "zod";
import { projectColors } from "./project-colors.js";

/**
 * The events a person chooses to be told about (spec §10.1, §10.2): new reports, reports assigned to them, mentions,
 * status changes of reports assigned to them.
 */
export const notificationEvents = ["newReports", "assigned", "mentioned", "statusChanged"] as const;

export type NotificationEvent = (typeof notificationEvents)[number];

/** Where a notification goes: the bell, or an e-mail. */
export type NotificationChannel = "hub" | "email";

const channelsSchema = z.object({ hub: z.boolean(), email: z.boolean() });

/** One person's hub-wide choices: each event on each channel. */
export const notificationChoicesSchema = z.object({
	newReports: channelsSchema,
	assigned: channelsSchema,
	mentioned: channelsSchema,
	statusChanged: channelsSchema,
}) satisfies z.ZodType<Record<NotificationEvent, unknown>>;

export type NotificationChoices = z.infer<typeof notificationChoicesSchema>;

/**
 * Profile → Notifications as `GET /me/notifications` answers it: whether e-mails are on, the hub-wide choices, and
 * "new reports" on each channel for each project whose reports the person reads (null: follow the hub-wide choice).
 */
export const notificationPrefsSchema = z.object({
	emailEnabled: z.boolean(),
	choices: notificationChoicesSchema,
	projects: z.array(
		z.object({
			projectId: z.number().int(),
			name: z.string(),
			color: z.enum(projectColors),
			hub: z.boolean().nullable(),
			email: z.boolean().nullable(),
		}),
	),
});

export type NotificationPrefs = z.infer<typeof notificationPrefsSchema>;

/** Every choice at once, as `PUT /me/notifications` replaces them: projects left out follow the hub-wide choice. */
export const notificationPrefsUpdateSchema = z
	.object({
		choices: notificationChoicesSchema,
		projects: z.array(
			z
				.object({
					projectId: z.number().int().positive(),
					hub: z.boolean().nullable(),
					email: z.boolean().nullable(),
				})
				.strict(),
		),
	})
	.strict()
	.refine((update) => new Set(update.projects.map((project) => project.projectId)).size === update.projects.length, {
		path: ["projects"],
		message: "Give each project once",
	});

export type NotificationPrefsUpdate = z.infer<typeof notificationPrefsUpdateSchema>;
