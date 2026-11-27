import { keyring, type Sealer, type Secrets } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { jobs } from "../db/schema/index.js";
import type { EmailPayload } from "../notify/email-job.js";
import type { HubEvent } from "../notify/events.js";
import type { SealedCounts } from "../security.js";

/** Each kind of job with its payload (spec §10.3). */
export interface JobPayloads {
	/** One e-mail (`email-job.ts`); its secret fields are sealed with `jobSealer()`. */
	"email.send": EmailPayload;
	/** One event, turned into the e-mails it gives as rights stand when it runs (`fan-out.ts`). */
	"notify.fan_out": { event: HubEvent };
	/** One attempt at a webhook delivery (`webhook-job.ts`); the delivery row holds the rest. */
	"webhook.deliver": { deliveryId: number };
	/** The daily maintenance (`recurring.ts`). */
	"jobs.prune": Record<string, never>;
	/** A secret rotation's reseal (`security.ts`), in batches; `resealed` counts the batches done. */
	"security.reseal": { resealed?: SealedCounts };
	/** Seals the screenshots stored in clear before step 6 (`security.ts`), in batches. */
	"security.seal_screenshots": Record<string, never>;
	/** The retention at once, outside the daily maintenance (Settings → Privacy, Apply now; `retention.ts`). */
	"privacy.retention": Record<string, never>;
	/** Back up now (Settings → Backups; `backups.ts`): the backup it writes. */
	"backup.run": { name: string };
}

export type JobKind = keyof JobPayloads;

/** A claimed job: `attempts` counts this one. */
export interface Job<K extends JobKind = JobKind> {
	id: number;
	kind: K;
	payload: JobPayloads[K];
	attempts: number;
}

/** How long a claimed job stays its worker's: longer than any timeout of a handler (spec §10.4). */
export const JOB_LEASE_MS = 120_000;

/** The sealer of a job payload's secret fields (invitation tokens), the same in the routes and the worker. */
export function jobSealer(secrets: Secrets): Sealer {
	return keyring(secrets, "job payload");
}

/** Drizzle's transaction, or the database itself. */
type Writer = Pick<HubDatabase, "insert">;

/**
 * Queues a job in the caller's transaction, so it exists only if the change that asked for it is committed. A job
 * whose `dedupeKey` is still pending is not queued again.
 */
export function enqueue<K extends JobKind>(
	tx: Writer,
	job: { kind: K; payload: JobPayloads[K]; runAt?: Date; dedupeKey?: string },
): void {
	const createdAt = new Date();
	tx.insert(jobs)
		.values({
			kind: job.kind,
			payload: job.payload,
			dedupeKey: job.dedupeKey,
			runAt: job.runAt ?? createdAt,
			createdAt,
		})
		.onConflictDoNothing()
		.run();
}

/**
 * Claims the oldest due job in one statement, counting the attempt and leasing it for `JOB_LEASE_MS`, so two workers
 * never run it at once and a job cut off by a crash runs again once its lease ends. With no `emailBudget` left,
 * e-mails are passed over: they wait for the pace without using an attempt (spec §10.1).
 */
export function claimJob(db: HubDatabase, now: Date, { emailBudget }: { emailBudget: number }): Job | undefined {
	const at = now.getTime();
	const row = db.$client
		.prepare<[number, number, number, number], { id: number; kind: string; payload_json: string; attempts: number }>(
			`UPDATE jobs SET attempts = attempts + 1, locked_until = ?
			WHERE id = (
				SELECT id FROM jobs
				WHERE done_at IS NULL AND failed_at IS NULL AND run_at <= ? AND (locked_until IS NULL OR locked_until <= ?)
					AND (kind != 'email.send' OR ? > 0)
				ORDER BY run_at, id LIMIT 1
			)
			RETURNING id, kind, payload_json, attempts`,
		)
		.get(at + JOB_LEASE_MS, at, at, emailBudget);
	if (!row) return undefined;
	return { id: row.id, kind: row.kind as JobKind, payload: JSON.parse(row.payload_json), attempts: row.attempts };
}
