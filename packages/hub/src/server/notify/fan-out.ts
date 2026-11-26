import type { Config } from "../config.js";
import type { HubDatabase } from "../db/database.js";
import { enqueue } from "../jobs/queue.js";
import type { JobHandler } from "../jobs/worker.js";
import { hubName } from "../settings.js";
import { queueWebhookDeliveries } from "./deliveries.js";
import type { EmailPayload } from "./email-job.js";
import type { HubEvent } from "./events.js";
import { forChannel, insertHubNotifications, recipientsOf } from "./hub-notifications.js";
import type { Mailers } from "./mailer.js";

// One team e-mail to queue, with the dedupe key that keeps a fan-out run twice (at least once) from doubling it.
type TeamEmail = { payload: EmailPayload; dedupeKey: string };

// The e-mail of an event to one person, and its dedupe key.
function teamEmail(event: HubEvent, userId: string): TeamEmail {
	switch (event.type) {
		case "report.created":
			return {
				payload: { template: "newReport", userId, event },
				dedupeKey: `email:new:${event.reports[0]?.id}:${userId}`,
			};
		case "report.assigned":
			return { payload: { template: "assigned", userId, event }, dedupeKey: `email:assigned:${event.id}:${userId}` };
		case "note.mentioned":
			return {
				payload: { template: "mentioned", userId, event },
				dedupeKey: `email:mention:${event.change.noteId}:${userId}`,
			};
		case "report.status_changed":
			return { payload: { template: "statusChanged", userId, event }, dedupeKey: `email:status:${event.id}:${userId}` };
	}
}

/**
 * The `notify.fan_out` handler: from one event's recipients (`recipientsOf()`), writes in one transaction the bell's
 * notifications of those who get it in the hub, always, and queues the e-mails of those who get it by e-mail while
 * e-mail is on (each checked again when sent); then its webhook deliveries (`queueWebhookDeliveries()`, the excerpt
 * cut to `webhookExcerptLength`). Once done, only the event's id and type stay.
 */
export function fanOutHandler({
	db,
	config,
	mailers,
}: {
	db: HubDatabase;
	config: Config;
	mailers: Mailers;
}): JobHandler<"notify.fan_out"> {
	return {
		async run({ event }, _job, { now, settings }) {
			const recipients = recipientsOf(db, event);
			const emails = mailers.current() ? forChannel(db, event.project.id, recipients, "email") : [];
			const hub = { name: hubName(db), url: config.url };
			db.transaction((tx) => {
				insertHubNotifications(db, event, recipients, now);
				for (const { userId } of emails) {
					const { payload, dedupeKey } = teamEmail(event, userId);
					enqueue(tx, { kind: "email.send", payload, dedupeKey });
				}
				queueWebhookDeliveries(db, event, { hub, excerptLength: settings.webhookExcerptLength, now });
			});
			return { status: "done" };
		},
		finishedPayload: ({ event }) => ({ event: { id: event.id, type: event.type } }),
	};
}
