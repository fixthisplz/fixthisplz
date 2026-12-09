import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/server/db/database.js";
import { migrationsFolder, migrationsUpTo, tempDataDir } from "./helpers.js";

describe("migration 0019_widget_display", () => {
	it("gives the projects of an upgraded hub every default (NULL), keeping their other settings, and stores JSON", () => {
		const dataDir = tempDataDir();
		const before = openDatabase(dataDir, migrationsUpTo("0018_tips"));
		before.$client.exec(`
			INSERT INTO projects (name, color, public_key, masking_enabled, masked_params)
				VALUES ('Shop', 'orange', 'pk_shop', 0, '["ticket"]');`);
		before.$client.close();

		const db = openDatabase(dataDir, migrationsFolder);
		expect(
			db.$client.prepare("SELECT name, masking_enabled, masked_params, widget_display FROM projects").all(),
		).toEqual([{ name: "Shop", masking_enabled: 0, masked_params: '["ticket"]', widget_display: null }]);
		db.$client.exec(`UPDATE projects SET widget_display = '{"display":{"mode":"hidden"}}'`);
		expect(
			db.$client.prepare("SELECT json_extract(widget_display, '$.display.mode') AS mode FROM projects").get(),
		).toEqual({
			mode: "hidden",
		});
	});
});
