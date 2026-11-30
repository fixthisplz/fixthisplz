import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/server/db/database.js";
import { migrationsFolder, migrationsUpTo, tempDataDir } from "./helpers.js";

describe("migration 0015_languages", () => {
	it("keeps the options people chose and makes their language automatic", () => {
		const dataDir = tempDataDir();
		const before = openDatabase(dataDir, migrationsUpTo("0014_report_privacy"));
		before.$client.exec(`
			INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at)
				VALUES ('u1', 'Ada', 'ada@example.com', 1, 'admin', 0, 0);
			INSERT INTO user_preferences (user_id, close_report_on_click_outside) VALUES ('u1', 1);`);
		before.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);

		expect(
			db.$client.prepare("SELECT user_id, close_report_on_click_outside, language FROM user_preferences").all(),
		).toEqual([{ user_id: "u1", close_report_on_click_outside: 1, language: null }]);
		expect(() => db.$client.exec("UPDATE user_preferences SET language = 'de'")).toThrow(/CHECK/);
	});
});
