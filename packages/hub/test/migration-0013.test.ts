import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/server/db/database.js";
import { migrationsFolder, migrationsUpTo, tempDataDir } from "./helpers.js";

describe("migration 0013_audit", () => {
	it("adds an empty audit log beside the rows written before", () => {
		const dataDir = tempDataDir();
		const before = openDatabase(dataDir, migrationsUpTo("0012_hub_notifications"));
		before.$client.exec(`
			INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at)
				VALUES ('u1', 'Mia', 'mia@example.com', 1, 'member', 0, 0);
			INSERT INTO projects (id, name, color, public_key, created_at) VALUES (1, 'Shop', 'orange', 'k1', 0);`);
		before.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);

		expect(db.$client.prepare("SELECT count(*) AS n FROM audit_log").get()).toEqual({ n: 0 });
		expect(db.$client.prepare("SELECT name FROM user").all()).toEqual([{ name: "Mia" }]);
		expect(
			db.$client
				.prepare("SELECT name FROM sqlite_master WHERE tbl_name = 'audit_log' AND type = 'index' ORDER BY name")
				.all(),
		).toEqual([
			{ name: "audit_action_idx" },
			{ name: "audit_actor_idx" },
			{ name: "audit_at_idx" },
			{ name: "audit_project_idx" },
		]);
		expect(db.$client.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
	});
});
