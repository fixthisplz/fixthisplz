import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/server/db/database.js";
import { migrationsFolder, migrationsUpTo, tempDataDir } from "./helpers.js";

describe("migration 0014_report_privacy", () => {
	it("adds the empty removal dates to the reports written before, and FTS5's secure-delete", () => {
		const dataDir = tempDataDir();
		const before = openDatabase(dataDir, migrationsUpTo("0013_audit"));
		before.$client.exec(`
			INSERT INTO projects (id, name, color, public_key, created_at) VALUES (1, 'Shop', 'orange', 'k1', 0);
			INSERT INTO statuses (project_id, key, label, color, position, is_done, is_locked)
				VALUES (1, 'new', 'New', 'orange', 0, 0, 1);
			INSERT INTO priorities (project_id, key, label, color, position, is_default)
				VALUES (1, 'normal', 'Normal', 'orange', 0, 1);
			INSERT INTO reports (project_id, number, description, page_url, context_json, has_screenshot, reporter_email_enc, reporter_email_hash, priority)
				VALUES (1, 1, 'Broken basket', 'https://shop.example.com/', '{}', 1, 'v1.x', 'h', 'normal');`);
		before.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);

		expect(
			db.$client
				.prepare(
					"SELECT description, has_screenshot, reporter_email_enc, screenshot_removed_at, reporter_email_removed_at, anonymised_at FROM reports",
				)
				.all(),
		).toEqual([
			{
				description: "Broken basket",
				has_screenshot: 1,
				reporter_email_enc: "v1.x",
				screenshot_removed_at: null,
				reporter_email_removed_at: null,
				anonymised_at: null,
			},
		]);
		expect(db.$client.prepare("SELECT v FROM reports_fts_config WHERE k = 'secure-delete'").pluck().get()).toBe(1);
		expect(db.$client.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
	});
});
