import hubPackage from "../../package.json" with { type: "json" };
import type { HubStatus } from "../shared/status.js";
import { backupStatus } from "./backups.js";
import type { Config } from "./config.js";
import type { HubDatabase } from "./db/database.js";
import { countJobs } from "./jobs/inspect.js";
import { checkSecret } from "./security.js";

/** How long the oldest job due and not running has waited, in seconds; null when none is due. */
function oldestDueSeconds(db: HubDatabase, now: Date): number | null {
	const at = now.getTime();
	const runAt = db.$client
		.prepare<[number, number], number | null>(
			`SELECT min(run_at) FROM jobs
			WHERE done_at IS NULL AND failed_at IS NULL AND run_at <= ? AND (locked_until IS NULL OR locked_until <= ?)`,
		)
		.pluck()
		.get(at, at);
	return runAt === null || runAt === undefined ? null : Math.floor((at - runAt) / 1000);
}

/**
 * The soft signals of spec §12, which never fail readiness: the hub's version, the free disk space against the
 * warning of Settings → Backups, the dead jobs and the oldest due job's wait, the last and next backup, a secret
 * rotation in progress.
 */
export function readStatus(db: HubDatabase, config: Config, now: Date): HubStatus {
	const backup = backupStatus(db, config.dataDir, now);
	return {
		version: hubPackage.version,
		disk: { freeBytes: backup.freeBytes, low: backup.lowDisk },
		jobs: { dead: countJobs(db, undefined, now).dead, oldestDueSeconds: oldestDueSeconds(db, now) },
		backup: { last: backup.last, nextAt: backup.nextAt },
		rotation: { inProgress: checkSecret(db, config) === "rotating" },
	};
}
