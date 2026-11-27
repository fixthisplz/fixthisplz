import { and, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import { dailyBackup } from "../backups.js";
import type { HubDatabase } from "../db/database.js";
import { jobs } from "../db/schema/index.js";
import { describeError, type Log } from "../log.js";
import { pruneDeliveries } from "../notify/deliveries.js";
import { pruneNotifications } from "../notify/hub-notifications.js";
import { runRetention } from "../retention.js";
import { readDeliverySettings, readGeneralSettings, readPrivacySettings } from "../settings.js";
import { enqueue } from "./queue.js";
import type { JobHandlers } from "./worker.js";

const DAY_MS = 86_400_000;

const MAINTENANCE_KEY = "recurring:jobs.prune";

/** The daily maintenance's next run: `hourUtc` o'clock UTC (Settings → Jobs), strictly after `now`. */
export function nextMaintenance(now: Date, hourUtc: number): Date {
	const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc);
	return new Date(today > now.getTime() ? today : today + DAY_MS);
}

/** Queues the daily maintenance unless it is already pending; `main.ts` calls it at every start. */
export function ensureRecurring(db: HubDatabase, now: Date): void {
	const runAt = nextMaintenance(now, readDeliverySettings(db).maintenanceHourUtc);
	db.transaction((tx) => enqueue(tx, { kind: "jobs.prune", payload: {}, runAt, dedupeKey: MAINTENANCE_KEY }));
}

/** Moves the waiting maintenance to the next run at the hour now set; a run under way keeps its own next run. */
export function rescheduleMaintenance(db: HubDatabase, now: Date): void {
	db.update(jobs)
		.set({ runAt: nextMaintenance(now, readDeliverySettings(db).maintenanceHourUtc) })
		.where(
			and(
				eq(jobs.dedupeKey, MAINTENANCE_KEY),
				isNull(jobs.doneAt),
				isNull(jobs.failedAt),
				or(isNull(jobs.lockedUntil), lt(jobs.lockedUntil, now)),
			),
		)
		.run();
}

/**
 * The daily maintenance (spec §10.3), each step logged and passed when it fails: the retention of Settings → Privacy
 * with its clean-up (`runRetention()`), then the jobs finished longer ago than their retention (none when it keeps
 * forever), the delivery log (`pruneDeliveries()`) and the bell's notifications (`pruneNotifications()`, Settings →
 * General's retention), then the day's backup and the pruning of the backups (`dailyBackup()`, Settings → Backups);
 * then it runs again at the next maintenance hour (Settings → Jobs). `privacy.retention` runs the retention alone at
 * once (Settings → Privacy, Apply now).
 */
export function recurringHandlers({ db, dataDir, log }: { db: HubDatabase; dataDir: string; log: Log }): JobHandlers {
	const retention = (now: Date) => runRetention({ db, dataDir, log }, readPrivacySettings(db), now);
	const step = async (name: string, run: () => unknown) => {
		try {
			await run();
		} catch (error) {
			log({ level: "error", message: "maintenance step failed", step: name, error: describeError(error) });
		}
	};
	return {
		"jobs.prune": {
			run: async (_payload, _job, { now, settings }) => {
				await step("retention", () => retention(now));
				await step("jobs", () => {
					if (settings.jobsRetentionDays === null) return;
					const before = new Date(now.getTime() - settings.jobsRetentionDays * DAY_MS);
					db.delete(jobs)
						.where(
							or(
								and(isNotNull(jobs.doneAt), lt(jobs.doneAt, before)),
								and(isNotNull(jobs.failedAt), lt(jobs.failedAt, before)),
							),
						)
						.run();
				});
				await step("deliveries", () => pruneDeliveries(db, settings, now));
				await step("notifications", () =>
					pruneNotifications(db, readGeneralSettings(db).notificationRetentionDays, now),
				);
				await step("backup", () => dailyBackup({ db, dataDir, log }, now));
				return { status: "reschedule", at: nextMaintenance(now, settings.maintenanceHourUtc) };
			},
		},
		"privacy.retention": {
			run: async (_payload, _job, { now }) => {
				retention(now);
				return { status: "done" };
			},
		},
	};
}
