import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/server/db/database.js";
import { readDeliverySettings, readGeneralSettings } from "../src/server/settings.js";
import { migrationsFolder, migrationsUpTo, tempDataDir } from "./helpers.js";

describe("migration 0011_delivery_settings", () => {
	it("moves the stored queue, e-mail and webhook values from notifications.* to delivery.*", () => {
		const dataDir = tempDataDir();
		const before = openDatabase(dataDir, migrationsUpTo("0010_webhooks"));
		before.$client.exec(`
			INSERT INTO settings (key, value_json) VALUES
				('notifications.maxAttempts', '3'),
				('notifications.retryDelaysSeconds', '[60,300]'),
				('notifications.jobsRetentionDays', 'null'),
				('general.hubName', '"Acme bugs"');`);
		before.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);

		expect(readDeliverySettings(db)).toMatchObject({
			maxAttempts: 3,
			retryDelaysSeconds: [60, 300],
			jobsRetentionDays: null,
		});
		expect(readGeneralSettings(db).hubName).toBe("Acme bugs");
		expect(db.$client.prepare("SELECT key FROM settings WHERE key LIKE 'notifications.%'").all()).toEqual([]);
	});
});
