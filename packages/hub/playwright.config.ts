import { defineConfig, devices } from "@playwright/test";
import { ADMIN_STATE, EXAMPLE_PORT, EXAMPLE_URL, HUB_URL } from "./e2e/hub.js";

/** The layout and accessibility checks: they measure the page rather than browser behaviour, so Chromium only. */
const LAYOUT = /(responsive|a11y|keyboard)\.spec\.ts$/;

// The built hub (`pnpm build`), started by e2e/global-setup.ts on a temporary folder with local webhooks allowed, and
// the production build of examples/basic on EXAMPLE_PORT, the site the journeys report from. The setup project creates
// the admin once; each browser then signs in with its saved session. CI runs the journeys (`--project=chromium
// --project=firefox`) and the layout checks (`--project=layout`) as two jobs.
export default defineConfig({
	testDir: "e2e",
	globalSetup: "./e2e/global-setup.ts",
	forbidOnly: Boolean(process.env.CI),
	// GitHub's runners have 4 cores; Playwright would use 2. The layout checks are about 650 short tests.
	workers: process.env.CI ? 4 : undefined,
	reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
	use: { baseURL: HUB_URL, colorScheme: "light", trace: "retain-on-failure" },
	projects: [
		{ name: "setup", testMatch: /admin\.setup\.ts$/ },
		{
			name: "chromium",
			dependencies: ["setup"],
			testIgnore: LAYOUT,
			use: { ...devices["Desktop Chrome"], storageState: ADMIN_STATE },
		},
		{
			name: "firefox",
			dependencies: ["setup"],
			testIgnore: LAYOUT,
			use: { ...devices["Desktop Firefox"], storageState: ADMIN_STATE },
		},
		{
			name: "layout",
			dependencies: ["setup"],
			testMatch: LAYOUT,
			use: { ...devices["Desktop Chrome"], storageState: ADMIN_STATE },
		},
	],
	webServer: {
		command: `vite build && vite preview --port ${EXAMPLE_PORT} --strictPort`,
		cwd: "../../examples/basic",
		url: EXAMPLE_URL,
		reuseExistingServer: !process.env.CI,
	},
});
