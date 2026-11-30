import { randomBytes } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { eq, isNotNull, sql } from "drizzle-orm";
import { recordAudit } from "./audit.js";
import { authSecret } from "./auth/auth.js";
import { twoFactorSealer } from "./auth/two-factor.js";
import type { Config } from "./config.js";
import { keyring, type Sealer, type Secrets } from "./crypto.js";
import type { HubDatabase } from "./db/database.js";
import { jobs, reports, settings, twoFactor, user, webhooks } from "./db/schema/index.js";
import { enqueue, jobSealer } from "./jobs/queue.js";
import type { JobHandlers } from "./jobs/worker.js";
import type { Log } from "./log.js";
import { mailServerSealer, readMailServer, writeMailServer } from "./notify/mail-server.js";
import { LOST_URL, type WebhookCrypto, webhookCrypto } from "./notify/webhooks.js";
import { type ReporterEmailCrypto, reporterEmailCrypto } from "./reporter-email.js";
import {
	legacyScreenshotPath,
	listScreenshotFolder,
	screenshotSealer,
	sealedScreenshotPath,
	writeScreenshot,
} from "./screenshots.js";

const KEY_CHECK = "security.keyCheck";
// The constant the key check seals: what it says does not matter, only that it opens.
const KEY_CHECK_TEXT = "FixThisPlz key check";
/** How many values of each kind one run of `security.reseal` or `security.seal_screenshots` handles. */
const BATCH = 500;

/** How many values of each kind a reseal moved or the forget mode forgot (audited as `secret.rotated` / `secret.forgotten`). */
export interface SealedCounts {
	reporterEmails: number;
	webhooks: number;
	mailServer: number;
	jobs: number;
	screenshots: number;
	/** Two-factor rows: their recovery codes (the hub's) and TOTP secret (Better Auth's). */
	twoFactor: number;
}

const NONE: SealedCounts = { reporterEmails: 0, webhooks: 0, mailServer: 0, jobs: 0, screenshots: 0, twoFactor: 0 };

/** The message the hub refuses to start with (spec §11.1); fixed, so it never holds a secret or a path. */
export class SecretMismatchError extends Error {
	override name = "SecretMismatchError";
	constructor() {
		super(
			[
				"The secret does not open the data this hub sealed (FIXTHISPLZ_SECRET changed?).",
				"  - Give the secret this hub was started with, or",
				"  - rotate: put the old one in FIXTHISPLZ_SECRET_PREVIOUS and the new one in FIXTHISPLZ_SECRET, or",
				"  - if the old secret is lost: start once with FIXTHISPLZ_FORGET_SEALED_DATA=true (reporter e-mails, screenshots, webhook URLs and the mail server's password are lost).",
			].join("\n"),
		);
	}
}

/** Every sealer of the hub, built once from its secrets. */
interface Sealers {
	reporterEmail: ReporterEmailCrypto;
	webhook: WebhookCrypto;
	mailServer: Sealer;
	job: Sealer;
	screenshot: Sealer;
	twoFactor: Sealer;
	keyCheck: Sealer;
}

function sealersOf(secrets: Secrets): Sealers {
	return {
		reporterEmail: reporterEmailCrypto(secrets),
		webhook: webhookCrypto(secrets),
		mailServer: mailServerSealer(secrets),
		job: jobSealer(secrets),
		screenshot: screenshotSealer(secrets),
		twoFactor: twoFactorSealer(secrets),
		keyCheck: keyring(secrets, "key check"),
	};
}

function opens<T>(open: (value: T) => unknown, value: T): boolean {
	try {
		open(value);
		return true;
	} catch {
		return false;
	}
}

const readKeyCheck = (db: HubDatabase) =>
	db.select({ value: settings.value }).from(settings).where(eq(settings.key, KEY_CHECK)).get()?.value as
		| string
		| undefined;

// Re-seals a value under the current secret.
const reseal = (sealer: Sealer, value: string) => sealer.seal(sealer.open(value));

function writeKeyCheck(db: Pick<HubDatabase, "insert">, sealer: Sealer): void {
	const value = sealer.seal(KEY_CHECK_TEXT);
	db.insert(settings)
		.values({ key: KEY_CHECK, value })
		.onConflictDoUpdate({ target: settings.key, set: { value } })
		.run();
}

// The sealed values of the database, as rows to check, reseal or forget.
const sealedEmails = (db: HubDatabase) =>
	db
		.select({ id: reports.id, sealed: reports.reporterEmailEnc })
		.from(reports)
		.where(isNotNull(reports.reporterEmailEnc))
		.all() as { id: number; sealed: string }[];

const sealedWebhooks = (db: HubDatabase) =>
	db.select({ id: webhooks.id, url: webhooks.urlEnc, secret: webhooks.secretEnc }).from(webhooks).all();

const sealedJobs = (db: HubDatabase) =>
	db.$client
		.prepare<[], { id: number; sealed: string }>(
			"SELECT id, json_extract(payload_json, '$.sealedToken') AS sealed FROM jobs WHERE sealed IS NOT NULL",
		)
		.all();

const twoFactorRows = (db: HubDatabase) =>
	db
		.select({ id: twoFactor.id, userId: twoFactor.userId, secret: twoFactor.secret, codes: twoFactor.backupCodes })
		.from(twoFactor)
		.all();

// Whether Better Auth's key of `secret` opens a TOTP secret it encrypted.
async function totpOpens(secret: Buffer, data: string): Promise<boolean> {
	try {
		await symmetricDecrypt({ key: authSecret(secret), data });
		return true;
	} catch {
		return false;
	}
}

function screenshotFiles(dataDir: string, extension: "sealed" | "jpg"): number[] {
	const pattern = new RegExp(`^(\\d+)\\.${extension}$`);
	return listScreenshotFolder(dataDir).flatMap((name) => {
		const id = pattern.exec(name)?.[1];
		return id ? [Number(id)] : [];
	});
}

/** Where the secret stands against the data (spec §11.1): `first` before any key check exists while it opens what is sealed. */
export type SecretCheck = "ok" | "rotating" | "mismatch" | "first";

/**
 * Checks the secret against the key check; before one exists (a new hub, or one upgraded from step 5), against the
 * sealed values of the database: `first` when there are none or one of them opens.
 */
export function checkSecret(db: HubDatabase, secrets: Secrets): SecretCheck {
	const sealers = sealersOf(secrets);
	const stored = readKeyCheck(db);
	if (stored !== undefined) {
		if (sealers.keyCheck.isCurrent(stored)) return "ok";
		return opens(sealers.keyCheck.open, stored) ? "rotating" : "mismatch";
	}
	const values: (readonly [(value: string) => unknown, string])[] = [
		...sealedEmails(db).map((row) => [sealers.reporterEmail.decrypt, row.sealed] as const),
		...sealedWebhooks(db)
			.filter((row) => row.url !== LOST_URL)
			.map((row) => [sealers.webhook.url.open, row.url] as const),
		...sealedJobs(db).map((row) => [sealers.job.open, row.sealed] as const),
	];
	const password = readMailServer(db)?.passwordSealed;
	if (password) values.push([sealers.mailServer.open, password]);
	if (values.length === 0 || values.some(([open, value]) => opens(open, value))) return "first";
	return "mismatch";
}

/**
 * Forgets every sealed value the secrets do not open (spec §11.1): reporter e-mails and their hashes go
 * (`reporter_email_removed_at` set), webhooks are disabled with their URL lost and a new signing secret, the mail
 * server loses its password, jobs with a sealed token are dead ("Secret changed") without it, sealed screenshots are
 * deleted (`screenshot_removed_at` set), two-factor rows are deleted with their accounts' two-factor turned off.
 * Audited `secret.forgotten` with the counts, when anything went.
 */
export function forgetSealedData(db: HubDatabase, config: Config, now: Date): SealedCounts {
	const sealers = sealersOf(config);
	const emails = sealedEmails(db).filter((row) => !opens(sealers.reporterEmail.decrypt, row.sealed));
	const hooks = sealedWebhooks(db).filter(
		(row) =>
			(row.url !== LOST_URL && !opens(sealers.webhook.url.open, row.url)) ||
			!opens(sealers.webhook.secret.open, row.secret),
	);
	const tokens = sealedJobs(db).filter((row) => !opens(sealers.job.open, row.sealed));
	const server = readMailServer(db);
	const password = server?.passwordSealed && !opens(sealers.mailServer.open, server.passwordSealed);
	const screenshots = screenshotFiles(config.dataDir, "sealed").filter(
		(id) => !opens(sealers.screenshot.openBytes, readFileSync(sealedScreenshotPath(config.dataDir, id))),
	);
	// The recovery codes and the TOTP secret come from the same secret: when the codes do not open, neither does it.
	const lostTwoFactor = twoFactorRows(db).filter((row) => !opens(sealers.twoFactor.open, row.codes));
	const counts: SealedCounts = {
		reporterEmails: emails.length,
		webhooks: hooks.length,
		mailServer: password ? 1 : 0,
		jobs: tokens.length,
		screenshots: screenshots.length,
		twoFactor: lostTwoFactor.length,
	};
	if (Object.values(counts).every((count) => count === 0)) return counts;

	db.transaction((tx) => {
		// One row at a time: a list of ids could pass SQLite's limit of bound values.
		for (const row of emails)
			tx.update(reports)
				.set({ reporterEmailEnc: null, reporterEmailHash: null, reporterEmailRemovedAt: now })
				.where(eq(reports.id, row.id))
				.run();
		for (const row of hooks)
			tx.update(webhooks)
				.set({
					urlEnc: LOST_URL,
					secretEnc: sealers.webhook.secret.seal(randomBytes(32).toString("hex")),
					enabled: false,
				})
				.where(eq(webhooks.id, row.id))
				.run();
		if (password && server) writeMailServer(tx, { ...server, passwordSealed: null });
		for (const row of tokens)
			tx.update(jobs)
				.set({
					payload: sql`json_remove(${jobs.payload}, '$.sealedToken')`,
					failedAt: sql`coalesce(${jobs.failedAt}, ${now.getTime()})`,
					lastError: "Secret changed",
					lockedUntil: null,
				})
				.where(eq(jobs.id, row.id))
				.run();
		for (const id of screenshots)
			tx.update(reports).set({ hasScreenshot: false, screenshotRemovedAt: now }).where(eq(reports.id, id)).run();
		for (const row of lostTwoFactor) {
			tx.delete(twoFactor).where(eq(twoFactor.id, row.id)).run();
			tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, row.userId)).run();
		}
		recordAudit(tx, { actor: null, action: "secret.forgotten", data: { ...counts } }, now);
	});
	for (const id of screenshots) rmSync(sealedScreenshotPath(config.dataDir, id), { force: true });
	return counts;
}

/**
 * Checks the secret at start-up, before anything else uses the database (spec §11.1): refuses a mismatch
 * (`SecretMismatchError`) unless `FIXTHISPLZ_FORGET_SEALED_DATA` forgets what it sealed; on the first start of step 6,
 * forgets the values an earlier secret sealed and writes the key check; during a rotation, queues the reseal. Queues
 * the sealing of screenshots stored in clear. Warns while the forget mode or the previous secret is set.
 */
export function startSecurity(
	{ db, config, log }: { db: HubDatabase; config: Config; log: Log },
	now = new Date(),
): void {
	let check = checkSecret(db, config);
	if (config.forgetSealedData)
		log({ level: "warn", message: "FIXTHISPLZ_FORGET_SEALED_DATA is on: remove it once the hub has started" });
	if (check === "mismatch") {
		if (!config.forgetSealedData) throw new SecretMismatchError();
		log({ level: "warn", message: "sealed data forgotten", ...forgetSealedData(db, config, now) });
		writeKeyCheck(db, sealersOf(config).keyCheck);
		check = "ok";
	} else if (check === "first") {
		forgetSealedData(db, config, now);
		// During a rotation the values may still be under the previous secret: so is the key check, until the reseal ends.
		const { previousSecret } = config;
		writeKeyCheck(db, sealersOf(previousSecret ? { secret: previousSecret } : config).keyCheck);
		check = previousSecret ? "rotating" : "ok";
	}
	if (check === "rotating") {
		log({ level: "warn", message: "secret rotation in progress" });
		db.transaction((tx) => enqueue(tx, { kind: "security.reseal", payload: {}, dedupeKey: "security:reseal" }));
	} else if (config.previousSecret) {
		log({ level: "warn", message: "secret rotated, remove FIXTHISPLZ_SECRET_PREVIOUS" });
	}
	if (screenshotFiles(config.dataDir, "jpg").length > 0)
		db.transaction((tx) =>
			enqueue(tx, { kind: "security.seal_screenshots", payload: {}, dedupeKey: "security:seal_screenshots" }),
		);
}

/**
 * The handlers of `security.reseal` and `security.seal_screenshots` (spec §11.1). The reseal moves at most `BATCH`
 * values of each kind a run onto the current secret (re-hashing the reporter e-mails; a two-factor row's TOTP secret
 * opened with Better Auth's key of the previous secret, encrypted with that of the current one), runs again at once while any
 * is left, then rewrites the key check, audits `secret.rotated` and logs that `FIXTHISPLZ_SECRET_PREVIOUS` can go.
 * The sealing seals `BATCH` screenshots from before step 6 a run and removes their clear file.
 */
export function securityHandlers({ db, config, log }: { db: HubDatabase; config: Config; log: Log }): JobHandlers {
	const sealers = sealersOf(config);
	const { dataDir } = config;
	return {
		"security.reseal": {
			async run(payload, _job, { now }) {
				const counts = { ...NONE, ...payload.resealed };
				let left = false;
				const stale = <T>(rows: T[], isStale: (row: T) => boolean) => {
					const found = rows.filter(isStale);
					left ||= found.length > BATCH;
					return found.slice(0, BATCH);
				};
				const emails = stale(sealedEmails(db), (row) => !sealers.reporterEmail.isCurrent(row.sealed));
				const hooks = stale(
					sealedWebhooks(db),
					(row) =>
						(row.url !== LOST_URL && !sealers.webhook.url.isCurrent(row.url)) ||
						!sealers.webhook.secret.isCurrent(row.secret),
				);
				const tokens = stale(sealedJobs(db), (row) => !sealers.job.isCurrent(row.sealed));
				const server = readMailServer(db);
				const password = server?.passwordSealed && !sealers.mailServer.isCurrent(server.passwordSealed);
				const twoFactors: { id: string; secret: string; codes: string }[] = [];
				for (const row of twoFactorRows(db)) {
					const totpStale = !(await totpOpens(config.secret, row.secret));
					if (!totpStale && sealers.twoFactor.isCurrent(row.codes)) continue;
					if (twoFactors.length === BATCH) {
						left = true;
						break;
					}
					const previous = config.previousSecret;
					const secret =
						totpStale && previous
							? await symmetricEncrypt({
									key: authSecret(config.secret),
									data: await symmetricDecrypt({ key: authSecret(previous), data: row.secret }),
								})
							: row.secret;
					twoFactors.push({ id: row.id, secret, codes: reseal(sealers.twoFactor, row.codes) });
				}
				db.transaction((tx) => {
					for (const row of twoFactors)
						tx.update(twoFactor)
							.set({ secret: row.secret, backupCodes: row.codes })
							.where(eq(twoFactor.id, row.id))
							.run();
					for (const row of emails) {
						const email = sealers.reporterEmail.decrypt(row.sealed);
						tx.update(reports)
							.set({
								reporterEmailEnc: sealers.reporterEmail.encrypt(email),
								reporterEmailHash: sealers.reporterEmail.hash(email),
							})
							.where(eq(reports.id, row.id))
							.run();
					}
					for (const row of hooks) {
						tx.update(webhooks)
							.set({
								...(row.url !== LOST_URL && { urlEnc: reseal(sealers.webhook.url, row.url) }),
								secretEnc: reseal(sealers.webhook.secret, row.secret),
							})
							.where(eq(webhooks.id, row.id))
							.run();
					}
					for (const row of tokens)
						tx.update(jobs)
							.set({
								payload: sql`json_set(${jobs.payload}, '$.sealedToken', ${reseal(sealers.job, row.sealed)})`,
							})
							.where(eq(jobs.id, row.id))
							.run();
					if (password && server?.passwordSealed)
						writeMailServer(tx, {
							...server,
							passwordSealed: reseal(sealers.mailServer, server.passwordSealed),
						});
				});
				const files: number[] = [];
				for (const id of screenshotFiles(dataDir, "sealed")) {
					const bytes = readFileSync(sealedScreenshotPath(dataDir, id));
					if (sealers.screenshot.isCurrent(bytes)) continue;
					if (files.length === BATCH) {
						left = true;
						break;
					}
					writeScreenshot(dataDir, sealers.screenshot, id, sealers.screenshot.openBytes(bytes));
					files.push(id);
				}
				const resealed: SealedCounts = {
					reporterEmails: counts.reporterEmails + emails.length,
					webhooks: counts.webhooks + hooks.length,
					mailServer: counts.mailServer + (password ? 1 : 0),
					jobs: counts.jobs + tokens.length,
					screenshots: counts.screenshots + files.length,
					twoFactor: counts.twoFactor + twoFactors.length,
				};
				if (left) return { status: "reschedule", at: now, payload: { resealed } };
				db.transaction((tx) => {
					writeKeyCheck(tx, sealers.keyCheck);
					recordAudit(tx, { actor: null, action: "secret.rotated", data: { ...resealed } }, now);
				});
				log({ level: "warn", message: "secret rotated, remove FIXTHISPLZ_SECRET_PREVIOUS", ...resealed });
				return { status: "done" };
			},
		},
		"security.seal_screenshots": {
			async run(_payload, _job, { now }) {
				const ids = screenshotFiles(dataDir, "jpg");
				for (const id of ids.slice(0, BATCH)) {
					const path = legacyScreenshotPath(dataDir, id);
					writeScreenshot(dataDir, sealers.screenshot, id, readFileSync(path));
					rmSync(path);
				}
				return ids.length > BATCH ? { status: "reschedule", at: now } : { status: "done" };
			},
		},
	};
}
