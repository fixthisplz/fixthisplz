import type { DeliveryState, WebhookEvent } from "../shared/webhooks.js";
import { messages } from "./messages.js";

// The events in the order the form offers them, without importing `webhookEvents`, whose module bundles Zod.
const EVENT_ORDER = Object.keys(messages.webhooks.eventHints) as WebhookEvent[];

/** The events once `event` is chosen (`on`) or not, in the order of the form, as a new array. */
export function withEvent(events: readonly WebhookEvent[], event: WebhookEvent, on: boolean): WebhookEvent[] {
	return EVENT_ORDER.filter((known) => (known === event ? on : events.includes(known)));
}

/** A webhook's events in a few words: "New reports, Assignments". */
export function eventsText(events: readonly WebhookEvent[]): string {
	return EVENT_ORDER.filter((event) => events.includes(event))
		.map((event) => messages.webhooks.eventNames[event])
		.join(", ");
}

/** Whether a delivery has finished (delivered, failed or skipped): only then can it be sent again. */
export function isFinished(state: DeliveryState): boolean {
	return state !== "pending" && state !== "retrying";
}
