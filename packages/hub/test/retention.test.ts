import { existsSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { insertAccount } from "../src/server/auth/accounts.js";
import { checkpoint } from "../src/server/db/database.js";
import {
	auditLog,
	invitations,
	jobs,
	reportActivity,
	reports,
	session,
	verification,
	webhookDeliveries,
	webhooks,
} from "../src/server/db/schema/index.js";
import { enqueue } from "../src/server/jobs/queue.js";
import { ensureRecurring } from "../src/server/jobs/recurring.js";
import { forgetReportsInQueue } from "../src/server/notify/deliveries.js";
import { createProject } from "../src/server/projects.js";
import { monthsBefore, previewRetention, runRetention } from "../src/server/retention.js";
import { SCREENSHOTS_FOLDER, sealedScreenshotPath } from "../src/server/screenshots.js";
import { changePrivacySettings, readPrivacySettings } from "../src/server/settings.js";
import { DEFAULT_PRIVACY_SETTINGS, type PrivacySettings } from "../src/shared/settings-values.js";
import { runJobs, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

const DAY = 86_400_000;
const NOW = new Date(Date.UTC(2026, 10, 26, 3));
const NOTHING: PrivacySettings = {
	doneReportsKeptMonths: null,
	screenshotsKeptDays: null,
	reporterEmailsKeptDays: null,
	closedInvitationsKeptDays: null,
	auditKeptDays: null,
};

type Hub = ReturnType<typeof testApp>;

async function hubWithProject() {
	const hub = testApp();
	const project = createProject(hub.db, { name: "Shop", color: "orange" });
	const logs = hub.logs;
	const deps = { db: hub.db, dataDir: hub.config.dataDir, log: (entry: (typeof logs)[number]) => logs.push(entry) };
	return { hub, project, deps };
}

// A report done at `doneAt` (or not done), with an e-mail and a screenshot.
async function doneReport(hub: Hub, projectId: number, doneAt: Date | null) {
	const id = await addReport(hub, projectId, { reporterEmail: "claire@example.fr", screenshot: true });
	if (doneAt) hub.db.update(reports).set({ status: "fixed", doneAt }).where(eq(reports.id, id)).run();
	return id;
}

const row = (hub: Hub, id: number) => hub.db.select().from(reports).where(eq(reports.id, id)).get();

describe("done reports", () => {
	it("go from the month they are kept for, with their history, search entry and screenshot", async () => {
		const { hub, project, deps } = await hubWithProject();
		const cutoff = monthsBefore(NOW, 6);
		const gone = await doneReport(hub, project.id, cutoff);
		const kept = await doneReport(hub, project.id, new Date(cutoff.getTime() + 1));
		const open = await doneReport(hub, project.id, null);
		hub.db
			.update(reports)
			.set({ createdAt: new Date(0) })
			.where(eq(reports.id, open))
			.run();
		const settings = { ...NOTHING, doneReportsKeptMonths: 6 };

		expect(previewRetention(hub.db, settings, NOW).doneReports).toBe(1);
		expect(runRetention(deps, settings, NOW)).toMatchObject({ doneReports: 1 });

		expect(row(hub, gone)).toBeUndefined();
		expect(row(hub, kept)).toBeDefined();
		expect(row(hub, open)).toBeDefined();
		expect(hub.db.select().from(reportActivity).where(eq(reportActivity.reportId, gone)).all()).toEqual([]);
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, gone))).toBe(false);
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, kept))).toBe(true);
		const found = hub.db.$client
			.prepare("SELECT rowid FROM reports_fts WHERE reports_fts MATCH 'pay'")
			.pluck()
			.all() as number[];
		expect(found.toSorted()).toEqual([kept, open].toSorted());
	});

	it("count months by the calendar, in UTC", () => {
		expect(monthsBefore(new Date(Date.UTC(2026, 10, 26, 3)), 1)).toEqual(new Date(Date.UTC(2026, 9, 26, 3)));
		expect(monthsBefore(new Date(Date.UTC(2026, 10, 26, 3)), 120)).toEqual(new Date(Date.UTC(2016, 10, 26, 3)));
	});

	it("are never removed while kept forever", async () => {
		const { hub, project, deps } = await hubWithProject();
		const id = await doneReport(hub, project.id, new Date(0));
		expect(previewRetention(hub.db, NOTHING, NOW)).toEqual({
			doneReports: 0,
			screenshots: 0,
			reporterEmails: 0,
			closedInvitations: 0,
			auditEntries: 0,
		});
		runRetention(deps, NOTHING, NOW);
		expect(row(hub, id)).toMatchObject({ hasScreenshot: true, reporterEmailRemovedAt: null });
	});

	it("leave no copy in the queue: their fan-outs, e-mails and webhook deliveries go", async () => {
		const { hub, project, deps } = await hubWithProject();
		const gone = await doneReport(hub, project.id, new Date(0));
		const kept = await doneReport(hub, project.id, null);
		const fanOuts = () =>
			hub.db
				.select({ payload: jobs.payload })
				.from(jobs)
				.where(eq(jobs.kind, "notify.fan_out"))
				.all()
				.map(({ payload }) => (payload as { event: { reports: { id: number }[] } }).event.reports[0]?.id);
		expect(fanOuts().toSorted()).toEqual([gone, kept].toSorted());

		runRetention(deps, { ...NOTHING, doneReportsKeptMonths: 1 }, NOW);

		expect(fanOuts()).toEqual([kept]);
	});

	it("keep the screenshot file when their deletion fails, and the other kinds still run", async () => {
		const { hub, project, deps } = await hubWithProject();
		const id = await doneReport(hub, project.id, new Date(0));
		hub.db
			.insert(invitations)
			.values({ email: "old@example.com", role: "admin", tokenHash: "h", expiresAt: new Date(0) })
			.run();
		hub.db.$client.exec("CREATE TRIGGER refuse BEFORE DELETE ON reports BEGIN SELECT RAISE(ABORT, 'refused'); END");

		const counts = runRetention(deps, { ...NOTHING, doneReportsKeptMonths: 1, closedInvitationsKeptDays: 1 }, NOW);

		expect(counts).toMatchObject({ doneReports: 0, closedInvitations: 1 });
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, id))).toBe(true);
		expect(hub.logs).toContainEqual(
			expect.objectContaining({ level: "error", message: "retention step failed", step: "doneReports" }),
		);
	});

	it("go 500 at a time", async () => {
		const { hub, project, deps } = await hubWithProject();
		const first = await doneReport(hub, project.id, new Date(0));
		hub.db.$client.exec(`
			WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1200)
			INSERT INTO reports (project_id, number, description, page_url, context_json, priority, status, done_at)
			SELECT ${project.id}, i + 10, 'Old', 'https://shop.example.com/', '{}', 'normal', 'fixed', 0 FROM n`);

		expect(runRetention(deps, { ...NOTHING, doneReportsKeptMonths: 1 }, NOW).doneReports).toBe(1201);
		expect(row(hub, first)).toBeUndefined();
		expect(hub.db.$client.prepare("SELECT count(*) FROM reports").pluck().get()).toBe(0);
	});
});

describe("screenshots of done reports", () => {
	it("go from the day they are kept for, the report staying", async () => {
		const { hub, project, deps } = await hubWithProject();
		const gone = await doneReport(hub, project.id, new Date(NOW.getTime() - 10 * DAY));
		const kept = await doneReport(hub, project.id, new Date(NOW.getTime() - 10 * DAY + 1));
		const settings = { ...NOTHING, screenshotsKeptDays: 10 };

		expect(previewRetention(hub.db, settings, NOW).screenshots).toBe(1);
		expect(runRetention(deps, settings, NOW)).toMatchObject({ screenshots: 1 });

		expect(row(hub, gone)).toMatchObject({ hasScreenshot: false, screenshotRemovedAt: NOW });
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, gone))).toBe(false);
		expect(row(hub, kept)).toMatchObject({ hasScreenshot: true, screenshotRemovedAt: null });
	});

	it("are not counted twice when their report goes too", async () => {
		const { hub, project } = await hubWithProject();
		await doneReport(hub, project.id, new Date(0));
		expect(
			previewRetention(
				hub.db,
				{ ...NOTHING, doneReportsKeptMonths: 1, screenshotsKeptDays: 1, reporterEmailsKeptDays: 1 },
				NOW,
			),
		).toMatchObject({ doneReports: 1, screenshots: 0, reporterEmails: 0 });
	});
});

describe("reporter e-mails of done reports", () => {
	it("are emptied from the day they are kept for", async () => {
		const { hub, project, deps } = await hubWithProject();
		const gone = await doneReport(hub, project.id, new Date(NOW.getTime() - 90 * DAY));
		const kept = await doneReport(hub, project.id, new Date(NOW.getTime() - 90 * DAY + 1));
		const open = await doneReport(hub, project.id, null);
		const settings = { ...NOTHING, reporterEmailsKeptDays: 90 };

		expect(previewRetention(hub.db, settings, NOW).reporterEmails).toBe(1);
		runRetention(deps, settings, NOW);

		expect(row(hub, gone)).toMatchObject({
			reporterEmailEnc: null,
			reporterEmailHash: null,
			reporterEmailRemovedAt: NOW,
		});
		expect(row(hub, kept)?.reporterEmailEnc).not.toBeNull();
		expect(row(hub, open)?.reporterEmailEnc).not.toBeNull();
	});
});

describe("closed invitations", () => {
	it("go from the day they are kept for, after acceptance, cancellation or expiry; open ones stay", async () => {
		const { hub, deps } = await hubWithProject();
		const at = (days: number, ms = 0) => new Date(NOW.getTime() - days * DAY + ms);
		const invite = (tokenHash: string, values: Partial<typeof invitations.$inferInsert>) =>
			hub.db
				.insert(invitations)
				.values({ email: `${tokenHash}@example.com`, role: "admin", tokenHash, expiresAt: at(-7), ...values })
				.run();
		invite("accepted", { acceptedAt: at(30) });
		invite("cancelled", { cancelledAt: at(30) });
		invite("expired", { expiresAt: at(30) });
		invite("recent", { acceptedAt: at(30, 1) });
		invite("open", {});
		const settings = { ...NOTHING, closedInvitationsKeptDays: 30 };

		expect(previewRetention(hub.db, settings, NOW).closedInvitations).toBe(3);
		runRetention(deps, settings, NOW);

		expect(
			hub.db
				.select({ tokenHash: invitations.tokenHash })
				.from(invitations)
				.all()
				.map(({ tokenHash }) => tokenHash)
				.toSorted(),
		).toEqual(["open", "recent"]);
	});
});

describe("audit entries", () => {
	it("go from the day they are kept for, then the run records itself", async () => {
		const { hub, deps } = await hubWithProject();
		const entry = (at: Date) => hub.db.insert(auditLog).values({ at, action: "job.retried", data: {} }).run();
		entry(new Date(NOW.getTime() - 30 * DAY));
		entry(new Date(NOW.getTime() - 30 * DAY + 1));
		const settings = { ...NOTHING, auditKeptDays: 30 };

		expect(previewRetention(hub.db, settings, NOW).auditEntries).toBe(1);
		runRetention(deps, settings, NOW);

		expect(hub.db.select({ action: auditLog.action, data: auditLog.data }).from(auditLog).all()).toEqual([
			{ action: "job.retried", data: {} },
			{
				action: "retention.ran",
				data: {
					doneReports: 0,
					screenshots: 0,
					reporterEmails: 0,
					closedInvitations: 0,
					auditEntries: 1,
					expiredSessions: 0,
					strayFiles: 0,
				},
			},
		]);
	});
});

describe("clean-up", () => {
	it("removes expired sessions and verification rows", async () => {
		const { hub, deps } = await hubWithProject();
		const userId = insertAccount(hub.db, { name: "Mia", email: "mia@example.com", role: "member", passwordHash: "x" });
		const sessionOf = (id: string, expiresAt: Date) =>
			hub.db.insert(session).values({ id, token: id, userId, expiresAt, updatedAt: NOW }).run();
		sessionOf("expired", new Date(NOW.getTime() - 1));
		sessionOf("valid", new Date(NOW.getTime() + DAY));
		hub.db
			.insert(verification)
			.values({ id: "v1", identifier: "i", value: "v", expiresAt: new Date(0) })
			.run();

		expect(runRetention(deps, NOTHING, NOW).expiredSessions).toBe(2);

		expect(hub.db.select({ id: session.id }).from(session).all()).toEqual([{ id: "valid" }]);
		expect(hub.db.select().from(verification).all()).toEqual([]);
	});

	it("removes temporary files older than an hour and screenshot files without a report", async () => {
		const { hub, project, deps } = await hubWithProject();
		const kept = await doneReport(hub, project.id, null);
		const folder = join(hub.config.dataDir, SCREENSHOTS_FOLDER);
		const file = (name: string, ageMs = 0) => {
			const path = join(folder, name);
			writeFileSync(path, "x");
			const at = new Date(NOW.getTime() - ageMs);
			utimesSync(path, at, at);
			return path;
		};
		const oldTmp = file("a.tmp", 3_600_000);
		const newTmp = file("b.tmp", 3_599_000);
		const orphan = file("99999.sealed");
		const legacyOrphan = file("99998.jpg");

		expect(runRetention(deps, NOTHING, NOW).strayFiles).toBe(3);

		expect([oldTmp, newTmp, orphan, legacyOrphan].map(existsSync)).toEqual([false, true, false, false]);
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, kept))).toBe(true);
	});

	it("checkpoints the WAL into the database file", async () => {
		const { hub } = await hubWithProject();
		hub.db.update(reports).set({ description: "x" }).run();
		checkpoint(hub.db);
		expect(hub.db.$client.pragma("wal_checkpoint(PASSIVE)")).toEqual([{ busy: 0, log: 0, checkpointed: 0 }]);
	});

	it("opens the database with secure_delete on", async () => {
		const { hub } = await hubWithProject();
		expect(hub.db.$client.pragma("secure_delete", { simple: true })).toBe(1);
	});
});

describe("the daily maintenance", () => {
	it("applies the retention set in Settings → Privacy", async () => {
		const { hub, project } = await hubWithProject();
		changePrivacySettings(hub.db, { doneReportsKeptMonths: 1 });
		const id = await doneReport(hub, project.id, new Date(0));
		ensureRecurring(hub.db, hub.clock.now());

		await runJobs(hub, { advanceMs: 2 * DAY });

		expect(row(hub, id)).toBeUndefined();
		expect(hub.db.select({ action: auditLog.action }).from(auditLog).all()).toContainEqual({
			action: "retention.ran",
		});
	});

	it("keeps pruning the queue when the retention fails", async () => {
		const { hub } = await hubWithProject();
		hub.db.$client.exec("DROP TABLE verification");
		hub.db
			.insert(jobs)
			.values({ kind: "jobs.prune", payload: {}, runAt: new Date(0), createdAt: new Date(0), doneAt: new Date(0) })
			.run();
		ensureRecurring(hub.db, hub.clock.now());

		await runJobs(hub, { advanceMs: 2 * DAY });

		expect(
			hub.db
				.select()
				.from(jobs)
				.where(eq(jobs.createdAt, new Date(0)))
				.all(),
		).toEqual([]);
		expect(hub.logs).toContainEqual(
			expect.objectContaining({ message: "retention step failed", step: "expiredSessions" }),
		);
	});

	it("starts at once with privacy.retention (Apply now)", async () => {
		const { hub, project } = await hubWithProject();
		changePrivacySettings(hub.db, { doneReportsKeptMonths: 1 });
		const id = await doneReport(hub, project.id, new Date(0));
		hub.db.transaction((tx) => enqueue(tx, { kind: "privacy.retention", payload: {}, dedupeKey: "privacy:retention" }));

		await runJobs(hub);

		expect(row(hub, id)).toBeUndefined();
		expect(readPrivacySettings(hub.db)).toEqual({ ...DEFAULT_PRIVACY_SETTINGS, doneReportsKeptMonths: 1 });
	});
});

describe("forgetReportsInQueue", () => {
	it("deletes the jobs and deliveries naming one of the reports, whatever their state, and keeps the others", async () => {
		const { hub, project } = await hubWithProject();
		const a = await doneReport(hub, project.id, null);
		const b = await doneReport(hub, project.id, null);
		const hook = hub.db
			.insert(webhooks)
			.values({
				projectId: project.id,
				urlEnc: "x",
				urlHint: "x",
				format: "json",
				events: [],
				secretEnc: "x",
				createdAt: NOW,
			})
			.returning()
			.get();
		const delivery = (reportId: number | null, state: "pending" | "succeeded") => {
			const inserted = hub.db
				.insert(webhookDeliveries)
				.values({
					webhookId: hook.id,
					eventId: "evt",
					event: "report.created",
					data: { report: reportId === null ? null : { id: reportId } } as never,
					state,
					createdAt: NOW,
				})
				.returning()
				.get();
			hub.db.transaction((tx) => enqueue(tx, { kind: "webhook.deliver", payload: { deliveryId: inserted.id } }));
			return inserted.id;
		};
		delivery(a, "pending");
		delivery(a, "succeeded");
		const other = delivery(b, "pending");
		const summary = delivery(null, "pending");
		hub.db.update(jobs).set({ failedAt: NOW }).where(eq(jobs.kind, "notify.fan_out")).run();

		hub.db.transaction((tx) => forgetReportsInQueue(tx, [a]));

		expect(
			hub.db
				.select({ id: webhookDeliveries.id })
				.from(webhookDeliveries)
				.all()
				.map(({ id }) => id)
				.toSorted(),
		).toEqual([other, summary].toSorted());
		const left = hub.db.select({ kind: jobs.kind, payload: jobs.payload }).from(jobs).all();
		expect(
			left
				.filter(({ kind }) => kind === "webhook.deliver")
				.map(({ payload }) => (payload as { deliveryId: number }).deliveryId)
				.toSorted(),
		).toEqual([other, summary].toSorted());
		expect(
			left
				.filter(({ kind }) => kind === "notify.fan_out")
				.map(({ payload }) => (payload as { event: { reports: { id: number }[] } }).event.reports[0]?.id),
		).toEqual([b]);
	});
});
