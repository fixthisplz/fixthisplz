import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/server/db/database.js";
import { migrationsFolder, migrationsUpTo, tempDataDir } from "./helpers.js";

describe("migration 0012_hub_notifications", () => {
	it("keeps the e-mail choices, gives the in-hub ones their defaults and status changes off by e-mail", () => {
		const dataDir = tempDataDir();
		const before = openDatabase(dataDir, migrationsUpTo("0011_delivery_settings"));
		before.$client.exec(`
			INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at)
				VALUES ('u1', 'Mia', 'mia@example.com', 1, 'member', 0, 0);
			INSERT INTO projects (id, name, color, public_key, created_at) VALUES (1, 'Shop', 'orange', 'k1', 0);
			INSERT INTO notification_prefs (user_id, project_id, on_new, on_assigned, on_mentioned)
				VALUES ('u1', NULL, 0, 1, 0), ('u1', 1, 1, 1, 1);`);
		before.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);

		expect(
			db.$client
				.prepare(
					`SELECT project_id, on_new, on_assigned, on_mentioned, on_status_changed,
						hub_on_new, hub_on_assigned, hub_on_mentioned, hub_on_status_changed
					FROM notification_prefs ORDER BY project_id`,
				)
				.all(),
		).toEqual([
			{
				project_id: null,
				on_new: 0,
				on_assigned: 1,
				on_mentioned: 0,
				on_status_changed: 0,
				hub_on_new: null,
				hub_on_assigned: 1,
				hub_on_mentioned: 1,
				hub_on_status_changed: 1,
			},
			expect.objectContaining({ project_id: 1, on_new: 1, hub_on_new: null }),
		]);
		expect(db.$client.prepare("SELECT count(*) AS n FROM notifications").get()).toEqual({ n: 0 });
	});
});
