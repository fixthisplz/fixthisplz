import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SCREENSHOTS_FOLDER } from "../src/server/screenshots.js";
import { testApp } from "./helpers.js";

const ALL_OK = { database: "ok", migrations: "ok", storage: "ok" };
// Root writes to any folder, whatever its mode: the storage checks need another user.
const asRoot = process.getuid?.() === 0;

const locked: string[] = [];
afterEach(() => {
	for (const folder of locked.splice(0)) chmodSync(folder, 0o700);
});
function lock(folder: string): void {
	chmodSync(folder, 0o500);
	locked.push(folder);
}

describe("GET /health/live", () => {
	it("answers while the process is up, never cached", async () => {
		const response = await testApp().app.request("/health/live");

		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({ status: "ok" });
	});
});

describe("GET /health/ready", () => {
	it("is ready once the database answers, every migration is applied and the data folder is writable", async () => {
		const response = await testApp().app.request("/health/ready");

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "ok", checks: ALL_OK });
	});

	it("is not ready when the database is closed", async () => {
		const { app, db } = testApp();
		db.$client.close();

		const response = await app.request("/health/ready");

		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({
			status: "unavailable",
			checks: { database: "failed", migrations: "failed", storage: "ok" },
		});
	});

	it("is not ready when a migration is not applied", async () => {
		const { app, db } = testApp();
		db.$client.exec("DELETE FROM schema_version WHERE rowid = (SELECT max(rowid) FROM schema_version)");

		const response = await app.request("/health/ready");

		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ status: "unavailable", checks: { ...ALL_OK, migrations: "failed" } });
	});

	it.skipIf(asRoot)("is not ready when the data folder is not writable", async () => {
		const { app, config } = testApp();
		lock(config.dataDir);

		const response = await app.request("/health/ready");

		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ status: "unavailable", checks: { ...ALL_OK, storage: "failed" } });
	});

	it.skipIf(asRoot)("is not ready when the screenshots folder is not writable", async () => {
		const { app, config } = testApp();
		const screenshots = join(config.dataDir, SCREENSHOTS_FOLDER);
		mkdirSync(screenshots);
		lock(screenshots);

		const response = await app.request("/health/ready");

		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ status: "unavailable", checks: { ...ALL_OK, storage: "failed" } });
	});

	it("is not ready while the hub is stopping", async () => {
		const { app, lifecycle } = testApp();
		lifecycle.stopping = true;

		const response = await app.request("/health/ready");

		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ status: "unavailable", checks: ALL_OK });
	});
});
