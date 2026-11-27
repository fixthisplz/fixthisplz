import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import schema from "@fixthisplz/schema/report.schema.json" with { type: "json" };
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { DATABASE_FILE, openDatabase } from "../src/server/db/database.js";
import { auditLog, jobs, reportActivity, reports, user } from "../src/server/db/schema/index.js";
import { applyErasureLedger, ERASURE_LEDGER, findReporterReports } from "../src/server/privacy.js";
import { createProject } from "../src/server/projects.js";
import { reporterEmailCrypto } from "../src/server/reporter-email.js";
import { sealedScreenshotPath } from "../src/server/screenshots.js";
import type { ReporterSearchResult } from "../src/shared/privacy.js";
import {
	ADMIN,
	call,
	memberSignedIn,
	migrationsFolder,
	runJobs,
	signedIn,
	type TestSession,
	tempDataDir,
	testApp,
} from "./helpers.js";
import { addReport, CONTEXT, jpeg } from "./report-fixtures.js";
import { readZip } from "./zip-reader.js";

const EMAIL = "Claire.Dupont@example.fr";
const OTHER = "someone.else@example.com";

type Hub = ReturnType<typeof testApp>;

/**
 * An admin and two projects: in A, a report from EMAIL with a screenshot and one from OTHER that mentions EMAIL in
 * its description; in B, a report from EMAIL typed otherwise; a note by the admin mentioning themself.
 */
async function hubWithReporter() {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const a = createProject(hub.db, { name: "Shop", color: "orange" });
	const b = createProject(hub.db, { name: "Blog", color: "green" });
	const own = await addReport(hub, a.id, { reporterEmail: EMAIL, screenshot: true });
	const mentioning = await addReport(hub, a.id, {
		reporterEmail: OTHER,
		description: `My colleague claire.dupont@example.fr saw it too.`,
		screenshot: true,
	});
	const inB = await addReport(hub, b.id, { reporterEmail: "  claire.dupont@EXAMPLE.fr " });
	const adminId = hub.db.select({ id: user.id }).from(user).get()?.id ?? "";
	await call(hub.app, "PATCH", `/api/v1/reports/${own}`, { session: admin, body: { status: "fixed" } });
	await call(hub.app, "POST", `/api/v1/reports/${own}/notes`, {
		session: admin,
		body: { body: `@${ADMIN.name} called her back.`, mentions: [adminId] },
	});
	return { hub, admin, a, b, own, mentioning, inB };
}

const post = (hub: Hub, path: string, session: TestSession | undefined, body: unknown) =>
	call(hub.app, "POST", `/api/v1/privacy/${path}`, { session, body });

async function search(hub: Hub, session: TestSession, email = EMAIL): Promise<ReporterSearchResult> {
	const response = await post(hub, "reporter/search", session, { email });
	expect(response.status).toBe(200);
	return (await response.json()) as ReporterSearchResult;
}

const row = (hub: Hub, id: number) => hub.db.select().from(reports).where(eq(reports.id, id)).get();

describe("access", () => {
	it("is for admins only", async () => {
		const { hub } = await hubWithReporter();
		const member = await memberSignedIn(hub, {
			scope: "all",
			rights: { reports: "write", settings: "write", notifications: "write" },
		});
		const routes: [string, string, unknown][] = [
			["GET", "/api/v1/privacy/retention/preview", undefined],
			["POST", "/api/v1/privacy/retention/run", undefined],
			["POST", "/api/v1/privacy/reporter/search", { email: EMAIL }],
			["POST", "/api/v1/privacy/reporter/export", { email: EMAIL, reportIds: [1] }],
			["POST", "/api/v1/privacy/reporter/erase", { email: EMAIL, reportIds: [1], mode: "delete" }],
		];
		for (const [method, path, body] of routes) {
			expect([path, (await call(hub.app, method, path, { body })).status]).toEqual([path, 401]);
			expect([path, (await call(hub.app, method, path, { body, session: member })).status]).toEqual([path, 403]);
		}
	});
});

describe("retention", () => {
	it("previews the next run and queues it at once", async () => {
		const { hub, admin, own } = await hubWithReporter();
		hub.db
			.update(reports)
			.set({ doneAt: new Date(0) })
			.where(eq(reports.id, own))
			.run();
		await call(hub.app, "PATCH", "/api/v1/settings/privacy", { session: admin, body: { doneReportsKeptMonths: 1 } });

		const preview = await call(hub.app, "GET", "/api/v1/privacy/retention/preview", { session: admin });
		expect(await preview.json()).toEqual({
			doneReports: 1,
			screenshots: 0,
			reporterEmails: 0,
			closedInvitations: 0,
			auditEntries: 0,
		});

		expect((await post(hub, "retention/run", admin, undefined)).status).toBe(202);
		expect((await post(hub, "retention/run", admin, undefined)).status).toBe(202);
		expect(hub.db.select().from(jobs).where(eq(jobs.kind, "privacy.retention")).all()).toHaveLength(1);
		await runJobs(hub);
		expect(row(hub, own)).toBeUndefined();
	});
});

describe("POST /privacy/reporter/search", () => {
	it("finds the address's reports in every project, whatever its case and spaces, and those mentioning it", async () => {
		const { hub, admin, a, b, own, mentioning, inB } = await hubWithReporter();

		const found = await search(hub, admin, "  CLAIRE.dupont@example.FR ");

		expect(found.reports.map(({ id }) => id).toSorted()).toEqual([own, inB].toSorted());
		expect(found.reports.find(({ id }) => id === own)).toMatchObject({
			projectId: a.id,
			projectName: "Shop",
			number: 1,
			status: { key: "fixed", label: null },
			hasScreenshot: true,
			anonymised: false,
		});
		expect(found.reports.find(({ id }) => id === inB)).toMatchObject({ projectId: b.id, hasScreenshot: false });
		expect(found.mentioned.map(({ id }) => id)).toEqual([mentioning]);
	});

	it("refuses what is not an address", async () => {
		const { hub, admin } = await hubWithReporter();
		expect((await post(hub, "reporter/search", admin, { email: "nope" })).status).toBe(400);
	});

	it("matches the hash of either secret during a rotation", async () => {
		const { hub, own, inB } = await hubWithReporter();
		const rotated = reporterEmailCrypto({ secret: randomBytes(32), previousSecret: hub.config.secret });

		const found = findReporterReports(hub.db, rotated, EMAIL);

		expect(found.reports.map(({ id }) => id).toSorted()).toEqual([own, inB].toSorted());
	});

	it("never puts the address in a log line or an audit entry", async () => {
		const { hub, admin, own, mentioning } = await hubWithReporter();
		await search(hub, admin);
		await post(hub, "reporter/export", admin, { email: EMAIL, reportIds: [own] });
		await post(hub, "reporter/erase", admin, { email: EMAIL, reportIds: [own, mentioning], mode: "anonymise" });

		const kept = JSON.stringify([hub.logs, hub.db.select().from(auditLog).all()]).toLowerCase();
		expect(kept).not.toContain("claire");
		expect(hub.db.select({ action: auditLog.action, data: auditLog.data }).from(auditLog).all()).toEqual(
			expect.arrayContaining([
				{ action: "privacy.searched", data: { reports: 2, mentioned: 1 } },
				{ action: "privacy.exported", data: { count: 1, reportIds: [own], includeNotes: false } },
				{ action: "privacy.erased", data: { mode: "anonymise", count: 2, reportIds: [own, mentioning] } },
			]),
		);
	});
});

describe("POST /privacy/reporter/export", () => {
	async function exported(hub: Hub, admin: TestSession, body: object) {
		const response = await post(hub, "reporter/export", admin, { email: EMAIL, ...body });
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/zip");
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(response.headers.get("content-disposition")).toMatch(
			/^attachment; filename="fixthisplz-reporter-\d{4}-\d{2}-\d{2}\.zip"$/,
		);
		const files = readZip(Buffer.from(await response.arrayBuffer()));
		const json = files.find(({ name }) => name === "reports.json")?.data.toString() ?? "";
		return { files, json, reports: JSON.parse(json).reports as Record<string, unknown>[] };
	}

	it("gives the reporter's reports, their screenshot, never the team's names nor another reporter's data", async () => {
		const { hub, admin, a, own, mentioning } = await hubWithReporter();

		const { files, json, reports: listed } = await exported(hub, admin, { reportIds: [own, mentioning] });

		expect(files.map(({ name }) => name).toSorted()).toEqual(["reports.json", `screenshots/${a.id}-1.jpg`]);
		expect(files.find(({ name }) => name.endsWith(".jpg"))?.data).toEqual(Buffer.from(jpeg(640, 480)));
		expect(listed[0]).toEqual({
			project: "Shop",
			number: 1,
			createdAt: expect.any(String),
			doneAt: expect.any(String),
			description: "The pay button does nothing.",
			pageUrl: CONTEXT.url,
			context: CONTEXT,
			reporterEmail: EMAIL,
			status: "Fixed",
			statusHistory: [{ at: expect.any(String), from: "New", to: "Fixed" }],
			screenshot: `screenshots/${a.id}-1.jpg`,
		});
		expect(listed[1]).toEqual({
			project: "Shop",
			number: 2,
			createdAt: expect.any(String),
			doneAt: null,
			description: "My colleague claire.dupont@example.fr saw it too.",
			pageUrl: CONTEXT.url,
			status: "New",
			statusHistory: [],
		});
		expect(json).not.toContain(OTHER);
		expect(json).not.toContain(ADMIN.name);
		expect(json).not.toContain(ADMIN.email);
	});

	it("adds the team's notes only when asked, their authors and mentions as Team member", async () => {
		const { hub, admin, own } = await hubWithReporter();

		expect((await exported(hub, admin, { reportIds: [own] })).reports[0]).not.toHaveProperty("notes");
		const { json, reports: listed } = await exported(hub, admin, { reportIds: [own], includeNotes: true });

		expect(listed[0]?.notes).toEqual([
			{ at: expect.any(String), author: "Team member", body: "@Team member called her back." },
		]);
		expect(json).not.toContain(ADMIN.name);
	});

	it("refuses a report the search does not find", async () => {
		const { hub, admin, own, b } = await hubWithReporter();
		const stranger = await addReport(hub, b.id, { reporterEmail: OTHER });
		const response = await post(hub, "reporter/export", admin, { email: EMAIL, reportIds: [own, stranger] });
		expect(response.status).toBe(409);
		expect((await response.json()).code).toBe("hub_privacy_changed");
	});
});

describe("POST /privacy/reporter/erase", () => {
	it("deletes the reports with their files and the queue's copies", async () => {
		const { hub, admin, own, inB } = await hubWithReporter();

		const response = await post(hub, "reporter/erase", admin, { email: EMAIL, reportIds: [own, inB], mode: "delete" });

		expect(await response.json()).toEqual({ erased: 2 });
		expect([row(hub, own), row(hub, inB)]).toEqual([undefined, undefined]);
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, own))).toBe(false);
		const named = hub.db
			.select({ payload: jobs.payload })
			.from(jobs)
			.all()
			.filter(({ payload }) =>
				(payload as { event?: { reports: { id: number }[] } }).event?.reports.some(({ id }) => id === own),
			);
		expect(named).toEqual([]);
		expect((await search(hub, admin)).reports).toEqual([]);
	});

	it("anonymises: number, status, history and notes stay; e-mail, screenshot, description, context and page go", async () => {
		const { hub, admin, own } = await hubWithReporter();
		const before = row(hub, own);

		await post(hub, "reporter/erase", admin, { email: EMAIL, reportIds: [own], mode: "anonymise" });

		const after = row(hub, own);
		expect(after).toMatchObject({
			number: before?.number,
			status: "fixed",
			description: "Erased at the reporter's request",
			pageUrl: "https://shop.example.com",
			reporterEmailEnc: null,
			reporterEmailHash: null,
			hasScreenshot: false,
			anonymisedAt: expect.any(Date),
		});
		const validate = addFormats(new Ajv2020({ strict: true })).compile(schema);
		expect(validate(after?.context)).toBe(true);
		expect(after?.context).toMatchObject({ url: "https://shop.example.com", user_agent: "", console: [] });
		expect(existsSync(sealedScreenshotPath(hub.config.dataDir, own))).toBe(false);
		expect(hub.db.select().from(reportActivity).where(eq(reportActivity.reportId, own)).all()).toHaveLength(3);
		const fts = (word: string) =>
			hub.db.$client.prepare("SELECT rowid FROM reports_fts WHERE reports_fts MATCH ?").pluck().all(word);
		expect(fts("pay")).not.toContain(own);
		expect(fts("erased")).toContain(own);

		const answer = await call(hub.app, "GET", `/api/v1/reports/${own}`, { session: admin });
		expect(await answer.json()).toMatchObject({ anonymisedAt: expect.any(String), reporterEmail: null });
	});

	it("refuses with 409 when the reports found changed since the search", async () => {
		const { hub, admin, own, inB } = await hubWithReporter();
		await post(hub, "reporter/erase", admin, { email: EMAIL, reportIds: [inB], mode: "delete" });

		const response = await post(hub, "reporter/erase", admin, { email: EMAIL, reportIds: [own, inB], mode: "delete" });

		expect(response.status).toBe(409);
		expect((await response.json()).code).toBe("hub_privacy_changed");
		expect(row(hub, own)).toBeDefined();
	});
});

describe("the erasure ledger", () => {
	it("erases again what a restored older database brings back, leaving a newer report with a reused id alone", async () => {
		const { hub, admin, own, inB, mentioning } = await hubWithReporter();
		const restored = tempDataDir();
		hub.db.$client.pragma("wal_checkpoint(TRUNCATE)");
		copyFileSync(join(hub.config.dataDir, DATABASE_FILE), join(restored, DATABASE_FILE));

		await post(hub, "reporter/erase", admin, { email: EMAIL, reportIds: [own], mode: "delete" });
		await post(hub, "reporter/erase", admin, { email: EMAIL, reportIds: [mentioning, inB], mode: "anonymise" });
		const ledger = readFileSync(join(hub.config.dataDir, ERASURE_LEDGER), "utf8").trim().split("\n");
		expect(ledger.map((line) => JSON.parse(line))).toEqual([
			{ at: expect.any(String), mode: "delete", reportIds: [own] },
			{ at: expect.any(String), mode: "anonymise", reportIds: [mentioning, inB] },
		]);
		expect(ledger.join("\n").toLowerCase()).not.toContain("claire");

		copyFileSync(join(hub.config.dataDir, ERASURE_LEDGER), join(restored, ERASURE_LEDGER));
		const old = openDatabase(restored, migrationsFolder);
		try {
			// A report created after the erasure, with the id of one it erased (a restored id sequence may reuse it).
			old.delete(reports).where(eq(reports.id, mentioning)).run();
			old.$client
				.prepare(
					"INSERT INTO reports (id, project_id, number, description, page_url, context_json, priority, created_at) SELECT ?, project_id, 99, 'Later', page_url, context_json, priority, ? FROM reports WHERE id = ?",
				)
				.run(mentioning, Date.now() + 60_000, own);
			mkdirSync(join(restored, "screenshots"), { recursive: true });

			expect(applyErasureLedger({ db: old, dataDir: restored, log: () => {} })).toBe(2);
			expect(applyErasureLedger({ db: old, dataDir: restored, log: () => {} })).toBe(0);

			const left = (id: number) => old.select().from(reports).where(eq(reports.id, id)).get();
			expect(left(own)).toBeUndefined();
			expect(left(inB)).toMatchObject({ anonymisedAt: expect.any(Date), reporterEmailEnc: null });
			expect(left(mentioning)).toMatchObject({ description: "Later", anonymisedAt: null });
		} finally {
			old.$client.close();
		}
	});

	it("finds nothing to do without a ledger", async () => {
		const { hub } = await hubWithReporter();
		expect(applyErasureLedger({ db: hub.db, dataDir: hub.config.dataDir, log: () => {} })).toBe(0);
	});
});
