import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/server/db/database.js";
import { migrationsFolder, migrationsUpTo, tempDataDir } from "./helpers.js";

describe("migration 0018_tips", () => {
	it("shows the tips to the people of an upgraded hub, keeps their options, and deletes dismissals with the person", () => {
		const dataDir = tempDataDir();
		const before = openDatabase(dataDir, migrationsUpTo("0017_two_factor"));
		before.$client.exec(`
			INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at)
				VALUES ('u1', 'Ada', 'ada@example.com', 1, 'admin', 0, 0);
			INSERT INTO user_preferences (user_id, close_report_on_click_outside, language) VALUES ('u1', 1, 'fr');`);
		before.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);
		expect(
			db.$client.prepare("SELECT close_report_on_click_outside, language, show_tips FROM user_preferences").all(),
		).toEqual([{ close_report_on_click_outside: 1, language: "fr", show_tips: 1 }]);
		db.$client.exec("INSERT INTO dismissed_tips (user_id, tip) VALUES ('u1', 'triage-first')");
		expect(() => db.$client.exec("INSERT INTO dismissed_tips (user_id, tip) VALUES ('u1', 'triage-first')")).toThrow(
			/UNIQUE|PRIMARY/,
		);
		expect(db.$client.prepare("SELECT tip, dismissed_at > 0 AS dated FROM dismissed_tips").all()).toEqual([
			{ tip: "triage-first", dated: 1 },
		]);
		db.$client.exec("DELETE FROM user");
		expect(db.$client.prepare("SELECT count(*) AS n FROM dismissed_tips").get()).toEqual({ n: 0 });
	});
});
