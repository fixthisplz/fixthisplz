import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { listAudit } from "../src/server/audit.js";
import { insertAccount } from "../src/server/auth/accounts.js";
import { authSecret } from "../src/server/auth/auth.js";
import { twoFactorSealer } from "../src/server/auth/two-factor.js";
import { type Config, loadConfig } from "../src/server/config.js";
import { keyring } from "../src/server/crypto.js";
import { type HubDatabase, openDatabase } from "../src/server/db/database.js";
import { jobs, reports, settings, twoFactor, user, webhooks } from "../src/server/db/schema/index.js";
import { jobHandlers } from "../src/server/jobs/handlers.js";
import { enqueue, jobSealer } from "../src/server/jobs/queue.js";
import { createWorker } from "../src/server/jobs/worker.js";
import type { LogEntry } from "../src/server/log.js";
import { mailServerSealer, readMailServer, saveMailServer } from "../src/server/notify/mail-server.js";
import { createMailers } from "../src/server/notify/mailer.js";
import { createWebhook, webhookCrypto } from "../src/server/notify/webhooks.js";
import { createProject } from "../src/server/projects.js";
import { reporterEmailCrypto } from "../src/server/reporter-email.js";
import {
	legacyScreenshotPath,
	removeScreenshot,
	screenshotSealer,
	sealedScreenshotPath,
} from "../src/server/screenshots.js";
import { checkSecret, SecretMismatchError, startSecurity } from "../src/server/security.js";
import { DEFAULT_DELIVERY_SETTINGS } from "../src/shared/settings-values.js";
import { HUB_URL, migrationsFolder, PUBLIC_ADDRESS, resolvesTo, tempDataDir, testClock } from "./helpers.js";
import { addReport, jpeg } from "./report-fixtures.js";

const EMAIL = "claire@example.fr";
const WEBHOOK_URL = "https://hooks.example.com/services/T0/B0/very-secret-path";
const SMTP_PASSWORD = "smtp-password-123";
const TOKEN = "invitation-token-abc";
const TOTP_SECRET = "a-totp-secret-of-32-characters!!";
const RECOVERY_CODES = JSON.stringify(["abcde-12345", "fghij-67890"]);

const newSecret = () => randomBytes(32);

function configOf(dataDir: string, secret: Buffer, more: Record<string, string> = {}): Config {
	return loadConfig({
		FIXTHISPLZ_SECRET: secret.toString("base64"),
		FIXTHISPLZ_URL: HUB_URL,
		FIXTHISPLZ_DATA_DIR: dataDir,
		...more,
	});
}

/** A hub's data folder with one of each sealed value, all sealed under `secret`. */
async function sealedHub(secret: Buffer) {
	const dataDir = tempDataDir();
	const db = openDatabase(dataDir, migrationsFolder);
	const config = configOf(dataDir, secret);
	const project = createProject(db, { name: "Shop", color: "orange" });
	const reportId = await addReport({ db, config }, project.id, { reporterEmail: EMAIL, screenshot: true });
	const webhook = createWebhook(db, webhookCrypto(config), project.id, {
		url: WEBHOOK_URL,
		format: "json",
		events: ["report.created"],
		enabled: true,
	});
	if (webhook === "limit") throw new Error("limit");
	saveMailServer(db, mailServerSealer(config), {
		host: "mail.example.com",
		port: 587,
		security: "starttls",
		user: "hub",
		password: SMTP_PASSWORD,
		from: "Bugs <bugs@example.com>",
	});
	db.transaction((tx) =>
		enqueue(tx, {
			kind: "email.send",
			payload: { template: "invitation", invitationId: 1, sealedToken: jobSealer(config).seal(TOKEN) },
			runAt: new Date(Date.now() + 86_400_000),
		}),
	);
	// A person with two-factor: the TOTP secret encrypted as Better Auth does, the recovery codes sealed by the hub.
	const userId = insertAccount(db, { name: "Ada", email: "ada@example.com", role: "admin", passwordHash: "unused" });
	db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, userId)).run();
	db.insert(twoFactor)
		.values({
			id: "tf1",
			userId,
			secret: await symmetricEncrypt({ key: authSecret(secret), data: TOTP_SECRET }),
			backupCodes: twoFactorSealer(config).seal(RECOVERY_CODES),
		})
		.run();
	return { db, dataDir, config, reportId, webhookId: webhook.row.id };
}

function started(db: HubDatabase, config: Config) {
	const logs: LogEntry[] = [];
	startSecurity({ db, config, log: (entry) => logs.push(entry) });
	return logs;
}

async function runAllJobs(db: HubDatabase, config: Config) {
	const log = () => {};
	const mailers = createMailers({ db, config, log });
	const handlers = jobHandlers({ db, config, mailers, resolve: resolvesTo(PUBLIC_ADDRESS), log });
	const clock = testClock(Date.now());
	const worker = createWorker({ db, handlers, log, now: clock.now, random: () => 0.5 });
	while ((await worker.runDue()) > 0) {}
}

const keyCheckOf = (db: HubDatabase) =>
	db.select().from(settings).where(eq(settings.key, "security.keyCheck")).get()?.value as string | undefined;
const auditActions = (db: HubDatabase) => listAudit(db, {}).entries.map((entry) => entry.action);
const reportOf = (db: HubDatabase, id: number) => db.select().from(reports).where(eq(reports.id, id)).get();
const webhookOf = (db: HubDatabase, id: number) => db.select().from(webhooks).where(eq(webhooks.id, id)).get();
const tokenJob = (db: HubDatabase) =>
	db
		.select()
		.from(jobs)
		.all()
		.find((job) => job.kind === "email.send");

/** Every sealed value of `sealedHub()` opens with `secret` alone. */
async function expectAllSealedUnder(
	db: HubDatabase,
	dataDir: string,
	secret: Buffer,
	reportId: number,
	webhookId: number,
) {
	const only = { secret };
	const report = reportOf(db, reportId);
	expect(reporterEmailCrypto(only).decrypt(report?.reporterEmailEnc ?? "")).toBe(EMAIL);
	expect(report?.reporterEmailHash).toBe(reporterEmailCrypto(only).hash(EMAIL));
	const webhook = webhookOf(db, webhookId);
	expect(webhookCrypto(only).url.open(webhook?.urlEnc ?? "")).toBe(WEBHOOK_URL);
	expect(webhookCrypto(only).secret.open(webhook?.secretEnc ?? "")).toMatch(/^[0-9a-f]{64}$/);
	expect(mailServerSealer(only).open(readMailServer(db)?.passwordSealed ?? "")).toBe(SMTP_PASSWORD);
	expect(jobSealer(only).open((tokenJob(db)?.payload as { sealedToken: string } | undefined)?.sealedToken ?? "")).toBe(
		TOKEN,
	);
	expect(screenshotSealer(only).openBytes(readFileSync(sealedScreenshotPath(dataDir, reportId)))).toEqual(
		Buffer.from(jpeg(640, 480)),
	);
	expect(keyring(only, "key check").isCurrent(keyCheckOf(db) ?? "")).toBe(true);
	const row = db.select().from(twoFactor).get();
	expect(twoFactorSealer(only).open(row?.backupCodes ?? "")).toBe(RECOVERY_CODES);
	expect(await symmetricDecrypt({ key: authSecret(secret), data: row?.secret ?? "" })).toBe(TOTP_SECRET);
}

describe("startSecurity()", () => {
	it("writes the key check on a new hub, and starts again with the same secret", () => {
		const dataDir = tempDataDir();
		const db = openDatabase(dataDir, migrationsFolder);
		const config = configOf(dataDir, newSecret());

		started(db, config);

		expect(keyCheckOf(db)).toMatch(/^v1\./);
		expect(checkSecret(db, config)).toBe("ok");
		expect(() => started(db, config)).not.toThrow();
	});

	it("refuses to start with another secret, with the fixed message naming the three ways out", async () => {
		const { db, dataDir, config } = await sealedHub(newSecret());
		started(db, config);
		const other = newSecret();
		const otherConfig = configOf(dataDir, other);

		expect(checkSecret(db, otherConfig)).toBe("mismatch");
		let thrown: unknown;
		try {
			started(db, otherConfig);
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toBeInstanceOf(SecretMismatchError);
		const message = (thrown as Error).message;
		expect(message).toContain("FIXTHISPLZ_SECRET_PREVIOUS");
		expect(message).toContain("FIXTHISPLZ_FORGET_SEALED_DATA=true");
		expect(message).not.toContain(other.toString("base64"));
		expect(message).not.toContain(config.secret.toString("base64"));
		expect(message).not.toContain(dataDir);
	});

	it("on a hub upgraded from step 5, writes the key check once a sealed value opens, and refuses another secret before", async () => {
		const secret = newSecret();
		const { db, dataDir, config } = await sealedHub(secret);
		expect(keyCheckOf(db)).toBeUndefined();

		expect(checkSecret(db, configOf(dataDir, newSecret()))).toBe("mismatch");
		expect(() => started(db, configOf(dataDir, newSecret()))).toThrow(SecretMismatchError);
		expect(keyCheckOf(db)).toBeUndefined();

		started(db, config);

		expect(checkSecret(db, config)).toBe("ok");
		expect(auditActions(db)).toEqual([]);
	});

	it("forgets, and audits, the values a secret changed during step 5 sealed, keeping those that open", async () => {
		const old = newSecret();
		const { db, dataDir, config, reportId } = await sealedHub(newSecret());
		const oldReport = await addReport({ db, config: configOf(dataDir, old) }, 1, { reporterEmail: "old@example.fr" });

		started(db, config);

		expect(reportOf(db, oldReport)).toMatchObject({ reporterEmailEnc: null, reporterEmailHash: null });
		expect(reportOf(db, oldReport)?.reporterEmailRemovedAt).toBeInstanceOf(Date);
		expect(reporterEmailCrypto(config).decrypt(reportOf(db, reportId)?.reporterEmailEnc ?? "")).toBe(EMAIL);
		const [entry] = listAudit(db, {}).entries;
		expect(entry).toMatchObject({ action: "secret.forgotten", actor: null });
		expect(entry?.data).toMatchObject({ reporterEmails: 1, webhooks: 0, mailServer: 0, jobs: 0, screenshots: 0 });
		expect(checkSecret(db, config)).toBe("ok");
	});

	describe("rotation", () => {
		it("re-seals every value under the new secret, then audits it and says the old one can go", async () => {
			const old = newSecret();
			const { db, dataDir, reportId, webhookId, config: oldConfig } = await sealedHub(old);
			started(db, oldConfig);
			const legacyFree = readdirSync(join(dataDir, "screenshots"));
			const secret = newSecret();
			const rotating = configOf(dataDir, secret, { FIXTHISPLZ_SECRET_PREVIOUS: old.toString("base64") });

			expect(checkSecret(db, rotating)).toBe("rotating");
			const logs = started(db, rotating);

			expect(JSON.stringify(logs)).toContain("secret rotation");
			expect(
				db
					.select()
					.from(jobs)
					.all()
					.map((job) => job.kind),
			).toContain("security.reseal");

			await runAllJobs(db, rotating);

			await expectAllSealedUnder(db, dataDir, secret, reportId, webhookId);
			expect(readdirSync(join(dataDir, "screenshots"))).toEqual(legacyFree);
			const [entry] = listAudit(db, {}).entries;
			expect(entry).toMatchObject({ action: "secret.rotated", actor: null });
			expect(entry?.data).toEqual({
				reporterEmails: 1,
				webhooks: 1,
				mailServer: 1,
				jobs: 1,
				screenshots: 1,
				twoFactor: 1,
			});
			expect(checkSecret(db, configOf(dataDir, secret))).toBe("ok");
			expect(JSON.stringify(started(db, rotating))).toContain("FIXTHISPLZ_SECRET_PREVIOUS");
		});

		it("keeps opening every value while the rotation is half done", async () => {
			const old = newSecret();
			const { db, dataDir, reportId, config: oldConfig } = await sealedHub(old);
			started(db, oldConfig);
			const secret = newSecret();
			const rotating = configOf(dataDir, secret, { FIXTHISPLZ_SECRET_PREVIOUS: old.toString("base64") });
			const resealedReport = await addReport({ db, config: rotating }, 1, { reporterEmail: "new@example.fr" });

			expect(reporterEmailCrypto(rotating).decrypt(reportOf(db, reportId)?.reporterEmailEnc ?? "")).toBe(EMAIL);
			expect(reporterEmailCrypto({ secret }).decrypt(reportOf(db, resealedReport)?.reporterEmailEnc ?? "")).toBe(
				"new@example.fr",
			);
			expect(screenshotSealer(rotating).openBytes(readFileSync(sealedScreenshotPath(dataDir, reportId)))).toEqual(
				Buffer.from(jpeg(640, 480)),
			);
		});

		it("re-seals more values than one batch over several runs", async () => {
			const old = newSecret();
			const { db, dataDir, config: oldConfig } = await sealedHub(old);
			const crypto = reporterEmailCrypto(oldConfig);
			const insert = db.$client.prepare(
				"INSERT INTO reports (project_id, number, description, page_url, context_json, priority, reporter_email_enc, reporter_email_hash) VALUES (1, ?, 'x', 'https://shop.example.com/', '{}', 'normal', ?, ?)",
			);
			db.$client.transaction(() => {
				for (let number = 2; number <= 1201; number++) insert.run(number, crypto.encrypt(EMAIL), crypto.hash(EMAIL));
			})();
			started(db, oldConfig);
			const secret = newSecret();
			const rotating = configOf(dataDir, secret, { FIXTHISPLZ_SECRET_PREVIOUS: old.toString("base64") });
			started(db, rotating);

			await runAllJobs(db, rotating);

			const hashes = db.$client.prepare("SELECT DISTINCT reporter_email_hash FROM reports").pluck().all();
			expect(hashes).toEqual([reporterEmailCrypto({ secret }).hash(EMAIL)]);
			expect(listAudit(db, {}).entries[0]?.data).toMatchObject({ reporterEmails: 1201 });
		});
	});

	describe("the forget mode", () => {
		it("forgets what the lost secret sealed, audits each effect, and writes a new key check", async () => {
			const { db, dataDir, reportId, webhookId, config: oldConfig } = await sealedHub(newSecret());
			started(db, oldConfig);
			const secret = newSecret();
			const forgetting = configOf(dataDir, secret, { FIXTHISPLZ_FORGET_SEALED_DATA: "true" });

			const logs = started(db, forgetting);

			expect(JSON.stringify(logs)).toContain("FIXTHISPLZ_FORGET_SEALED_DATA");
			const report = reportOf(db, reportId);
			expect(report).toMatchObject({ reporterEmailEnc: null, reporterEmailHash: null, hasScreenshot: false });
			expect(report?.reporterEmailRemovedAt).toBeInstanceOf(Date);
			expect(report?.screenshotRemovedAt).toBeInstanceOf(Date);
			expect(existsSync(sealedScreenshotPath(dataDir, reportId))).toBe(false);
			const webhook = webhookOf(db, webhookId);
			expect(webhook).toMatchObject({ enabled: false, urlEnc: "" });
			expect(webhookCrypto({ secret }).secret.open(webhook?.secretEnc ?? "")).toMatch(/^[0-9a-f]{64}$/);
			expect(readMailServer(db)).toMatchObject({ host: "mail.example.com", passwordSealed: null });
			const job = tokenJob(db);
			expect(job).toMatchObject({ lastError: "Secret changed" });
			expect(job?.failedAt).toBeInstanceOf(Date);
			expect(job?.payload).not.toHaveProperty("sealedToken");
			expect(db.select().from(twoFactor).all()).toEqual([]);
			expect(db.select({ on: user.twoFactorEnabled }).from(user).all()).toEqual([{ on: false }]);
			const [entry] = listAudit(db, {}).entries;
			expect(entry).toMatchObject({ action: "secret.forgotten", actor: null });
			expect(entry?.data).toEqual({
				reporterEmails: 1,
				webhooks: 1,
				mailServer: 1,
				jobs: 1,
				screenshots: 1,
				twoFactor: 1,
			});
			expect(checkSecret(db, configOf(dataDir, secret))).toBe("ok");
		});

		it("changes nothing but warns when the secret matches", async () => {
			const { db, dataDir, reportId, config } = await sealedHub(newSecret());
			started(db, config);
			const before = reportOf(db, reportId);

			const logs = started(db, configOf(dataDir, config.secret, { FIXTHISPLZ_FORGET_SEALED_DATA: "true" }));

			expect(logs).toContainEqual(expect.objectContaining({ level: "warn" }));
			expect(reportOf(db, reportId)).toEqual(before);
			expect(auditActions(db)).toEqual([]);
		});
	});

	describe("screenshots from before step 6", () => {
		it("are sealed by the security.seal_screenshots job queued at start", async () => {
			const { db, dataDir, config, reportId } = await sealedHub(newSecret());
			rmSync(sealedScreenshotPath(dataDir, reportId));
			writeFileSync(legacyScreenshotPath(dataDir, reportId), jpeg(640, 480));

			started(db, config);
			expect(
				db
					.select()
					.from(jobs)
					.all()
					.map((job) => job.kind),
			).toContain("security.seal_screenshots");
			await runAllJobs(db, config);

			expect(existsSync(legacyScreenshotPath(dataDir, reportId))).toBe(false);
			expect(screenshotSealer(config).openBytes(readFileSync(sealedScreenshotPath(dataDir, reportId)))).toEqual(
				Buffer.from(jpeg(640, 480)),
			);
			expect(readdirSync(join(dataDir, "screenshots"))).toEqual([`${reportId}.sealed`]);
		});

		it("never bring back a screenshot removed while the job runs", async () => {
			const { db, dataDir, config, reportId } = await sealedHub(newSecret());
			rmSync(sealedScreenshotPath(dataDir, reportId));
			writeFileSync(legacyScreenshotPath(dataDir, reportId), jpeg(640, 480));
			const log = () => {};
			const handlers = jobHandlers({
				db,
				config,
				mailers: createMailers({ db, config, log }),
				resolve: resolvesTo(PUBLIC_ADDRESS),
				log,
			});

			const run = handlers["security.seal_screenshots"]?.run({}, undefined as never, {
				now: new Date(),
				settings: DEFAULT_DELIVERY_SETTINGS,
			});
			removeScreenshot(dataDir, reportId);

			await expect(run).resolves.toEqual({ status: "done" });
			expect(readdirSync(join(dataDir, "screenshots"))).toEqual([]);
		});
	});
});
