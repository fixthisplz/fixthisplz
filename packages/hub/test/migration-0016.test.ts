import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/server/db/database.js";
import { migrationsFolder, migrationsUpTo, tempDataDir } from "./helpers.js";

describe("migration 0016_api_keys", () => {
	it("keeps the people of an upgraded hub, who hold no key, and deletes a key with its owner", () => {
		const dataDir = tempDataDir();
		const before = openDatabase(dataDir, migrationsUpTo("0015_languages"));
		before.$client.exec(`
			INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at)
				VALUES ('u1', 'Ada', 'ada@example.com', 1, 'admin', 0, 0);`);
		before.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);
		db.$client.exec(`
			INSERT INTO api_keys (user_id, name, prefix, token_hash, read_only) VALUES ('u1', 'CI', 'sk_abcdefgh', 'h', 0);`);

		expect(db.$client.prepare("SELECT name, created_at > 0 AS dated, expires_at FROM api_keys").all()).toEqual([
			{ name: "CI", dated: 1, expires_at: null },
		]);
		expect(() =>
			db.$client.exec(
				"INSERT INTO api_keys (user_id, name, prefix, token_hash, read_only) VALUES ('u1', 'B', 'p', 'h', 0)",
			),
		).toThrow(/UNIQUE/);
		db.$client.exec("DELETE FROM user");
		expect(db.$client.prepare("SELECT count(*) AS n FROM api_keys").get()).toEqual({ n: 0 });
	});
});
