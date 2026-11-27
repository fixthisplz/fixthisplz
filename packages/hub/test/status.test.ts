import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { recordAudit } from "../src/server/audit.js";
import { jobs } from "../src/server/db/schema/index.js";
import { startSecurity } from "../src/server/security.js";
import { call, memberSignedIn, runJobs, signedIn, signInAgain, testApp } from "./helpers.js";

const disk = vi.hoisted(() => ({ freeBytes: undefined as number | undefined }));
vi.mock("node:fs", async (original) => {
	const fs = await original<typeof import("node:fs")>();
	const statfsSync = ((path: string) => {
		const real = fs.statfsSync(path);
		return disk.freeBytes === undefined ? real : { ...real, bsize: 1, bavail: disk.freeBytes };
	}) as typeof fs.statfsSync;
	return { ...fs, statfsSync };
});
afterEach(() => {
	disk.freeBytes = undefined;
});

const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string })
	.version;
const MB = 1024 * 1024;

async function status(hub: ReturnType<typeof testApp>, session: Awaited<ReturnType<typeof signedIn>>) {
	const response = await call(hub.app, "GET", "/api/v1/status", { session });
	expect(response.status).toBe(200);
	return response.json();
}

describe("GET /status", () => {
	it("is for admins only", async () => {
		const hub = testApp();
		await signedIn(hub.app);
		const member = await memberSignedIn(hub, null);

		expect((await call(hub.app, "GET", "/api/v1/status")).status).toBe(401);
		expect((await call(hub.app, "GET", "/api/v1/status", { session: member })).status).toBe(403);
	});

	it("tells the version and that nothing needs attention on a new hub", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);

		const body = await status(hub, session);

		expect(body).toMatchObject({
			version: VERSION,
			disk: { low: false },
			jobs: { dead: 0, oldestDueSeconds: null },
			backup: { last: null },
			rotation: { inProgress: false },
		});
		expect(body.disk.freeBytes).toBeGreaterThan(0);
		expect(new Date(body.backup.nextAt).getUTCHours()).toBe(3);
	});

	it("says the free space is low under the warning of Settings → Backups", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);
		disk.freeBytes = 1023 * MB;

		expect((await status(hub, session)).disk).toEqual({ freeBytes: 1023 * MB, low: true });
		await call(hub.app, "PATCH", "/api/v1/settings/backups", { session, body: { lowDiskWarningMb: 1000 } });
		expect((await status(hub, session)).disk.low).toBe(false);
	});

	it("counts the dead jobs and tells how long the oldest due job has waited", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);
		const now = Date.now();
		const job = { kind: "notify.fan_out", payload: {}, createdAt: new Date(now - 600_000) } as const;
		hub.db
			.insert(jobs)
			.values([
				{ ...job, runAt: new Date(now - 120_000) },
				{ ...job, runAt: new Date(now - 30_000) },
				{ ...job, runAt: new Date(now + 600_000) },
				{ ...job, runAt: new Date(now - 900_000), failedAt: new Date(now - 60_000), lastError: "Gone" },
				{ ...job, runAt: new Date(now - 900_000), doneAt: new Date(now - 60_000) },
			])
			.run();

		const { jobs: counted } = await status(hub, session);

		expect(counted.dead).toBe(1);
		expect(counted.oldestDueSeconds).toBeGreaterThanOrEqual(120);
		expect(counted.oldestDueSeconds).toBeLessThan(180);
	});

	it("reads the last backup's result from the audit, and no next run while the daily backup is off", async () => {
		const hub = testApp();
		const session = await signedIn(hub.app);
		const at = new Date("2026-11-26T03:00:00.000Z");
		const target = { kind: "backup", id: "fixthisplz-2026-11-26.db" };
		recordAudit(hub.db, { actor: null, action: "backup.created", target, data: { name: target.id } }, at);
		recordAudit(
			hub.db,
			{ actor: null, action: "backup.failed", target, data: { name: target.id, reason: "Not enough disk space" } },
			at,
		);
		await call(hub.app, "PATCH", "/api/v1/settings/backups", { session, body: { enabled: false } });

		expect((await status(hub, session)).backup).toEqual({
			last: { at: at.toISOString(), result: "failed", name: target.id, error: "Not enough disk space" },
			nextAt: null,
		});
	});

	it("tells a secret rotation in progress, until its reseal ends", async () => {
		const first = testApp();
		await signedIn(first.app);
		startSecurity({ ...first, log: () => {} });
		const previous = first.config.secret.toString("base64");
		first.db.$client.close();
		const hub = testApp({
			dataDir: first.config.dataDir,
			env: { FIXTHISPLZ_SECRET: randomBytes(32).toString("base64"), FIXTHISPLZ_SECRET_PREVIOUS: previous },
		});
		startSecurity({ ...hub, log: () => {} });
		const session = await signInAgain(hub.app);

		expect((await status(hub, session)).rotation).toEqual({ inProgress: true });
		await runJobs(hub);
		expect((await status(hub, session)).rotation).toEqual({ inProgress: false });
	});
});
