import { z } from "zod";
import { MAX_WEBHOOK_URL_LENGTH } from "./limits.js";

/** A webhook's formats (spec §10.2): generic signed JSON, or a Slack, Discord or Teams incoming webhook. */
export const webhookFormats = ["json", "slack", "discord", "teams"] as const;
export type WebhookFormat = (typeof webhookFormats)[number];

/** The events a webhook chooses from; `test` is only sent by the Test button. */
export const webhookEvents = ["report.created", "report.status_changed", "report.assigned"] as const;
export type WebhookEvent = (typeof webhookEvents)[number];

/** Where a delivery stands: waiting for its first attempt, waiting to try again, or finished. */
export const deliveryStates = ["pending", "retrying", "succeeded", "failed", "skipped"] as const;
export type DeliveryState = (typeof deliveryStates)[number];

const eventsSchema = z
	.array(z.enum(webhookEvents))
	.min(1)
	.refine((events) => new Set(events).size === events.length, { error: "each event once" })
	.describe("The events it receives, at least one");

/** A webhook as lists show it: never its URL (a bearer secret for chat services) nor its signing secret. */
export const webhookSchema = z.object({
	id: z.number().int(),
	projectId: z.number().int(),
	urlHint: z.string().describe("The host and the end of the path, such as `hooks.slack.com/…/a1b2`"),
	format: z.enum(webhookFormats),
	events: z.array(z.enum(webhookEvents)),
	enabled: z.boolean(),
	urlLost: z
		.boolean()
		.describe("The URL was lost with the secret that sealed it: enter it again to enable the webhook"),
	createdAt: z.iso.datetime(),
	lastDelivery: z
		.object({ state: z.enum(deliveryStates), at: z.iso.datetime() })
		.nullable()
		.describe("The latest delivery, null before the first"),
});
export type Webhook = z.infer<typeof webhookSchema>;

/** One webhook in full: `url` only for someone with `notifications: write`, null otherwise or once lost. */
export const webhookDetailSchema = webhookSchema.extend({ url: z.string().nullable() });
export type WebhookDetail = z.infer<typeof webhookDetailSchema>;

const urlSchema = z.string().trim().min(1).max(MAX_WEBHOOK_URL_LENGTH).describe("An https URL");

/** A new webhook; enabled unless told otherwise. */
export const newWebhookSchema = z.strictObject({
	url: urlSchema,
	format: z.enum(webhookFormats),
	events: eventsSchema,
	enabled: z.boolean().default(true),
});
export type NewWebhook = z.infer<typeof newWebhookSchema>;

/** A change of a webhook: at least one field. */
export const webhookPatchSchema = z
	.strictObject({ url: urlSchema, format: z.enum(webhookFormats), events: eventsSchema, enabled: z.boolean() })
	.partial()
	.refine((patch) => Object.keys(patch).length > 0, { error: "change at least one field" });
export type WebhookPatch = z.infer<typeof webhookPatchSchema>;

/** A webhook's signing secret, shown on creation, on reveal and on rotation. */
export const webhookSecretSchema = z.object({ secret: z.string() });

/** What the Test button got: the receiver's status, or why nothing was received. */
export const webhookTestResultSchema = z.object({
	ok: z.boolean(),
	status: z.number().int().nullable(),
	error: z.string().nullable(),
});
export type WebhookTestResult = z.infer<typeof webhookTestResultSchema>;

/** One delivery of an event to a webhook, with its last attempt; `error` never holds the URL. */
export const deliverySchema = z.object({
	id: z.number().int(),
	eventId: z.string(),
	event: z.enum([...webhookEvents, "test"]),
	state: z.enum(deliveryStates),
	attempts: z.number().int(),
	createdAt: z.iso.datetime(),
	lastAttemptAt: z.iso.datetime().nullable(),
	nextAttemptAt: z.iso.datetime().nullable(),
	responseStatus: z.number().int().nullable(),
	responseMs: z.number().int().nullable(),
	responseExcerpt: z.string().nullable().describe("The start of the receiver's answer, at most 500 characters"),
	error: z.string().nullable(),
});
export type Delivery = z.infer<typeof deliverySchema>;
