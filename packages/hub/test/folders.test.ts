import { describe, expect, it } from "vitest";
import { packageFolders } from "../src/server/folders.js";

describe("packageFolders", () => {
	it("finds the migrations, the dashboard and the widget two levels above the server's module", () => {
		expect(packageFolders("file:///opt/hub/dist/server/main.js")).toEqual({
			migrations: "/opt/hub/migrations",
			ui: "/opt/hub/dist/ui",
			widget: "/opt/hub/dist/widget",
		});
	});

	it("decodes a path with a space or non-ASCII characters", () => {
		expect(packageFolders("file:///home/a%20b/proj%C3%A9t/hub/src/server/main.ts")).toEqual({
			migrations: "/home/a b/projét/hub/migrations",
			ui: "/home/a b/projét/hub/dist/ui",
			widget: "/home/a b/projét/hub/dist/widget",
		});
	});
});
