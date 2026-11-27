import { randomBytes } from "node:crypto";
import { and, count, desc, eq } from "drizzle-orm";
import type { NewWebhook, Webhook, WebhookDetail, WebhookPatch } from "../../shared/webhooks.js";
import { keyring, type Sealer, type Secrets } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { webhookDeliveries, webhooks } from "../db/schema/index.js";
import { readDeliverySettings } from "../settings.js";
import { urlHint } from "./webhook-url.js";

/** A `webhooks` row. */
export type WebhookRow = typeof webhooks.$inferSelect;

/** The sealers of a webhook's URL (a bearer secret for chat services) and signing secret, each its own purpose. */
export interface WebhookCrypto {
	url: Sealer;
	secret: Sealer;
}

/** Builds `WebhookCrypto` from `FIXTHISPLZ_SECRET`; once, then pass it. */
export function webhookCrypto(secrets: Secrets): WebhookCrypto {
	return { url: keyring(secrets, "webhook url"), secret: keyring(secrets, "webhook secret") };
}

// 256 random bits in hex, the HMAC key of the generic format's signature.
const newSecret = () => randomBytes(32).toString("hex");

function lastDelivery(db: HubDatabase, webhookId: number): Webhook["lastDelivery"] {
	const row = db
		.select({
			state: webhookDeliveries.state,
			at: webhookDeliveries.lastAttemptAt,
			createdAt: webhookDeliveries.createdAt,
		})
		.from(webhookDeliveries)
		.where(eq(webhookDeliveries.webhookId, webhookId))
		.orderBy(desc(webhookDeliveries.id))
		.limit(1)
		.get();
	return row ? { state: row.state, at: (row.at ?? row.createdAt).toISOString() } : null;
}

/** The `url_enc` of a webhook whose URL the forget mode lost (spec §11.1): disabled until a URL is entered again. */
export const LOST_URL = "";

function describe(db: HubDatabase, row: WebhookRow): Webhook {
	return {
		id: row.id,
		projectId: row.projectId,
		urlHint: row.urlHint,
		format: row.format,
		events: row.events,
		enabled: row.enabled,
		urlLost: row.urlEnc === LOST_URL,
		createdAt: row.createdAt.toISOString(),
		lastDelivery: lastDelivery(db, row.id),
	};
}

/** A project's webhooks, oldest first, never with their URL or secret. */
export function listWebhooks(db: HubDatabase, projectId: number): Webhook[] {
	return db
		.select()
		.from(webhooks)
		.where(eq(webhooks.projectId, projectId))
		.orderBy(webhooks.id)
		.all()
		.map((row) => describe(db, row));
}

/** One webhook of this project; undefined for an unknown id or another project's webhook. */
export function findWebhook(db: HubDatabase, projectId: number, id: number): WebhookRow | undefined {
	return db
		.select()
		.from(webhooks)
		.where(and(eq(webhooks.id, id), eq(webhooks.projectId, projectId)))
		.get();
}

/** A webhook in full: its URL decrypted only `withUrl` (`notifications: write`). */
export function describeWebhook(
	db: HubDatabase,
	crypto: WebhookCrypto,
	row: WebhookRow,
	withUrl: boolean,
): WebhookDetail {
	return { ...describe(db, row), url: withUrl && row.urlEnc !== LOST_URL ? crypto.url.open(row.urlEnc) : null };
}

/**
 * Adds a webhook with a new secret, answered once; `"limit"` when the project already has `maxWebhooksPerProject`
 * (lowering the setting keeps the existing ones). The URL must have passed `checkWebhookUrl()`.
 */
export function createWebhook(
	db: HubDatabase,
	crypto: WebhookCrypto,
	projectId: number,
	input: NewWebhook,
): { row: WebhookRow; secret: string } | "limit" {
	return db.transaction((tx) => {
		const { maxWebhooksPerProject } = readDeliverySettings(db);
		const existing = tx.select({ total: count() }).from(webhooks).where(eq(webhooks.projectId, projectId)).get();
		if ((existing?.total ?? 0) >= maxWebhooksPerProject) return "limit";
		const secret = newSecret();
		const row = tx
			.insert(webhooks)
			.values({
				projectId,
				urlEnc: crypto.url.seal(input.url),
				urlHint: urlHint(input.url),
				format: input.format,
				events: input.events,
				secretEnc: crypto.secret.seal(secret),
				enabled: input.enabled,
				createdAt: new Date(),
			})
			.returning()
			.get();
		return { row, secret };
	});
}

/** Changes a webhook; a new URL must have passed `checkWebhookUrl()`. */
export function updateWebhook(
	db: HubDatabase,
	crypto: WebhookCrypto,
	row: WebhookRow,
	patch: WebhookPatch,
): WebhookRow {
	const { url, ...rest } = patch;
	return db
		.update(webhooks)
		.set({ ...rest, ...(url === undefined ? {} : { urlEnc: crypto.url.seal(url), urlHint: urlHint(url) }) })
		.where(eq(webhooks.id, row.id))
		.returning()
		.get() as WebhookRow;
}

/** Deletes a webhook; its deliveries go with it, and their jobs are skipped. */
export function deleteWebhook(db: HubDatabase, row: WebhookRow): void {
	db.delete(webhooks).where(eq(webhooks.id, row.id)).run();
}

/** The webhook's signing secret. */
export function revealWebhookSecret(crypto: WebhookCrypto, row: WebhookRow): string {
	return crypto.secret.open(row.secretEnc);
}

/** Replaces the signing secret, answering the new one; deliveries still waiting are signed with it. */
export function rotateWebhookSecret(db: HubDatabase, crypto: WebhookCrypto, row: WebhookRow): string {
	const secret = newSecret();
	db.update(webhooks)
		.set({ secretEnc: crypto.secret.seal(secret) })
		.where(eq(webhooks.id, row.id))
		.run();
	return secret;
}
