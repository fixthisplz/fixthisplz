import { and, isNotNull, lt, or } from "drizzle-orm";
import type { HubDatabase } from "../db/database.js";
import { jobs } from "../db/schema/index.js";
import { pruneDeliveries } from "../notify/deliveries.js";
import { pruneNotifications } from "../notify/hub-notifications.js";
import { readGeneralSettings } from "../settings.js";
import { enqueue } from "./queue.js";
import type { JobHandlers } from "./worker.js";

const DAY_MS = 86_400_000;

/** The daily maintenance's hour: 03:00 UTC, the next one strictly after `now`. */
export function nextMaintenance(now: Date): Date {
	const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 3);
	return new Date(today > now.getTime() ? today : today + DAY_MS);
}

/** Queues the daily maintenance unless it is already pending; `main.ts` calls it at every start. */
export function ensureRecurring(db: HubDatabase, now: Date): void {
	db.transaction((tx) =>
		enqueue(tx, { kind: "jobs.prune", payload: {}, runAt: nextMaintenance(now), dedupeKey: "recurring:jobs.prune" }),
	);
}

/**
 * The daily maintenance (spec §10.3): deletes the jobs finished longer ago than the retention setting (none when it
 * keeps forever), prunes the delivery log (`pruneDeliveries()`) and the bell's notifications (`pruneNotifications()`,
 * Settings → General's retention), then runs again at the next 03:00 UTC. Step 6's retention, session clean-up and
 * backup join it.
 */
export function recurringHandlers(db: HubDatabase): JobHandlers {
	return {
		"jobs.prune": {
			run: async (_payload, _job, { now, settings }) => {
				if (settings.jobsRetentionDays !== null) {
					const before = new Date(now.getTime() - settings.jobsRetentionDays * DAY_MS);
					db.delete(jobs)
						.where(
							or(
								and(isNotNull(jobs.doneAt), lt(jobs.doneAt, before)),
								and(isNotNull(jobs.failedAt), lt(jobs.failedAt, before)),
							),
						)
						.run();
				}
				pruneDeliveries(db, settings, now);
				pruneNotifications(db, readGeneralSettings(db).notificationRetentionDays, now);
				return { status: "reschedule", at: nextMaintenance(now) };
			},
		},
	};
}
