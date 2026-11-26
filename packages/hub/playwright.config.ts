import { defineConfig, devices } from "@playwright/test";
import { ADMIN_STATE, HUB_URL } from "./e2e/hub.js";

// The built hub (`pnpm build`), started by e2e/global-setup.ts on a temporary folder with local webhooks allowed.
// The setup project creates the admin once; each browser then signs in with its saved session. The responsive check
// (every screen at 390, 768 and 1280 px) runs in Chromium only, as it measures layout rather than browser behaviour.
export default defineConfig({
	testDir: "e2e",
	globalSetup: "./e2e/global-setup.ts",
	forbidOnly: Boolean(process.env.CI),
	reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
	use: { baseURL: HUB_URL, colorScheme: "light", trace: "retain-on-failure" },
	projects: [
		{ name: "setup", testMatch: /admin\.setup\.ts$/ },
		{
			name: "chromium",
			dependencies: ["setup"],
			use: { ...devices["Desktop Chrome"], storageState: ADMIN_STATE },
		},
		{
			name: "firefox",
			dependencies: ["setup"],
			testIgnore: /responsive\.spec\.ts$/,
			use: { ...devices["Desktop Firefox"], storageState: ADMIN_STATE },
		},
	],
});
