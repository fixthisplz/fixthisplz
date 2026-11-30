import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/server/db/database.js";
import { migrationsFolder, migrationsUpTo, tempDataDir } from "./helpers.js";

describe("migration 0017_two_factor", () => {
	it("keeps the people of an upgraded hub with two-factor off, and deletes a two-factor row with its owner", () => {
		const dataDir = tempDataDir();
		const before = openDatabase(dataDir, migrationsUpTo("0016_api_keys"));
		before.$client.exec(`
			INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at)
				VALUES ('u1', 'Ada', 'ada@example.com', 1, 'admin', 0, 0);`);
		before.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);
		expect(db.$client.prepare("SELECT name, two_factor_enabled FROM user").all()).toEqual([
			{ name: "Ada", two_factor_enabled: 0 },
		]);
		db.$client.exec(`INSERT INTO two_factor (id, secret, backup_codes, user_id) VALUES ('t1', 's', 'b', 'u1');`);
		expect(
			db.$client.prepare("SELECT verified, failed_verification_count, locked_until FROM two_factor").all(),
		).toEqual([{ verified: 1, failed_verification_count: 0, locked_until: null }]);
		db.$client.exec("DELETE FROM user");
		expect(db.$client.prepare("SELECT count(*) AS n FROM two_factor").get()).toEqual({ n: 0 });
	});
});
