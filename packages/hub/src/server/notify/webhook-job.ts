import { eq } from "drizzle-orm";
import type { Config } from "../config.js";
import type { HubDatabase } from "../db/database.js";
import { webhookDeliveries, webhooks } from "../db/schema/index.js";
import type { JobHandler } from "../jobs/worker.js";
import { readGeneralSettings } from "../settings.js";
import type { DeliveryRow } from "./deliveries.js";
import { signBody, webhookBody } from "./webhook-payload.js";
import { type PostOutcome, postWebhook } from "./webhook-send.js";
import { checkWebhookUrl, pinnedLookup, type Resolve, type UrlRefusal } from "./webhook-url.js";
import { LOST_URL, type WebhookCrypto, type WebhookRow } from "./webhooks.js";

/** What sending a webhook needs: the database, `FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS`, the sealers and the resolver. */
export interface WebhookJobDeps {
	db: HubDatabase;
	config: Config;
	crypto: WebhookCrypto;
	resolve: Resolve;
}

// A URL refused when it is sent: a private address is for good, a name that does not resolve may come back.
const REFUSED: Record<UrlRefusal | "lost", { error: string; permanent: boolean }> = {
	private: { error: "Address not public", permanent: true },
	scheme: { error: "URL no longer allowed", permanent: true },
	unresolvable: { error: "Host not resolvable", permanent: false },
	lost: { error: "URL lost: enter it again", permanent: true },
};

/**
 * One attempt of a delivery (spec §10.2): the URL checked again (and again at connect time, `pinnedLookup()`), the
 * body made at `now` (its timestamp and signature fresh), posted within `timeoutMs`; the delivery row records the
 * attempt, `succeeded` on a 2xx answer and `failed` on a permanent failure or on the `last` attempt, its state
 * otherwise left to the queue (`retryRecorded`).
 */
export async function attemptDelivery(
	{ db, config, crypto, resolve }: WebhookJobDeps,
	webhook: WebhookRow,
	delivery: DeliveryRow,
	{ now, attempts, timeoutMs, last = false }: { now: Date; attempts: number; timeoutMs: number; last?: boolean },
): Promise<PostOutcome> {
	const allowLocal = config.allowLocalWebhooks;
	const checked =
		webhook.urlEnc === LOST_URL
			? { reason: "lost" as const }
			: await checkWebhookUrl(crypto.url.open(webhook.urlEnc), { resolve, allowLocal });
	let outcome: PostOutcome;
	if ("reason" in checked) {
		outcome = { ok: false, status: null, ms: null, excerpt: null, ...REFUSED[checked.reason] };
	} else {
		const body = webhookBody(webhook.format, delivery.data, now.toISOString(), readGeneralSettings(db).defaultLanguage);
		const headers: Record<string, string> = { "content-type": "application/json", "user-agent": "FixThisPlz-Hub" };
		if (webhook.format === "json") {
			headers["x-fixthisplz-event"] = delivery.event;
			headers["x-fixthisplz-delivery"] = String(delivery.id);
			headers["x-fixthisplz-webhook-version"] = "1";
			headers["x-fixthisplz-signature"] = signBody(crypto.secret.open(webhook.secretEnc), body);
		}
		const lookup = pinnedLookup(resolve, allowLocal);
		outcome = await postWebhook({ url: checked.url, body, headers, timeoutMs, lookup });
	}
	db.update(webhookDeliveries)
		.set({
			attempts,
			lastAttemptAt: now,
			nextAttemptAt: null,
			responseStatus: outcome.status,
			responseMs: outcome.ms,
			responseExcerpt: outcome.excerpt,
			error: outcome.ok ? null : outcome.error,
			...(outcome.ok ? { state: "succeeded" as const } : outcome.permanent || last ? { state: "failed" as const } : {}),
		})
		.where(eq(webhookDeliveries.id, delivery.id))
		.run();
	return outcome;
}

/**
 * The `webhook.deliver` handler: skipped when the webhook is gone (its deliveries with it) or disabled; otherwise one
 * attempt, the timeout from `webhookTimeoutSeconds`. A failure is retried on the queue's delays (`Retry-After`
 * followed), except a permanent one; the row says `retrying` with its next attempt, or `failed` once dead; `retrying`
 * again when an admin retries the job, `skipped` when one cancels it.
 */
export function webhookHandler(deps: WebhookJobDeps): JobHandler<"webhook.deliver"> {
	const { db } = deps;
	return {
		async run({ deliveryId }, job, { now, settings }) {
			const found = db
				.select({ delivery: webhookDeliveries, webhook: webhooks })
				.from(webhookDeliveries)
				.innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
				.where(eq(webhookDeliveries.id, deliveryId))
				.get();
			if (!found) return { status: "skip", reason: "Webhook deleted" };
			if (!found.webhook.enabled) {
				db.update(webhookDeliveries).set({ state: "skipped" }).where(eq(webhookDeliveries.id, deliveryId)).run();
				return { status: "skip", reason: "Webhook disabled" };
			}
			const outcome = await attemptDelivery(deps, found.webhook, found.delivery, {
				now,
				attempts: job.attempts,
				timeoutMs: settings.webhookTimeoutSeconds * 1000,
			});
			if (outcome.ok) return { status: "done" };
			if (outcome.permanent) return { status: "fail", error: outcome.error };
			return {
				status: "retry",
				error: outcome.error,
				...(outcome.retryAfterMs === undefined ? {} : { afterMs: outcome.retryAfterMs }),
			};
		},
		revived({ deliveryId }, now) {
			db.update(webhookDeliveries)
				.set({ state: "retrying", nextAttemptAt: now })
				.where(eq(webhookDeliveries.id, deliveryId))
				.run();
		},
		cancelled({ deliveryId }) {
			db.update(webhookDeliveries)
				.set({ state: "skipped", nextAttemptAt: null, error: "Cancelled" })
				.where(eq(webhookDeliveries.id, deliveryId))
				.run();
		},
		retryRecorded({ deliveryId }, job, next) {
			db.update(webhookDeliveries)
				.set({ attempts: job.attempts, state: next ? "retrying" : "failed", nextAttemptAt: next })
				.where(eq(webhookDeliveries.id, deliveryId))
				.run();
		},
	};
}
