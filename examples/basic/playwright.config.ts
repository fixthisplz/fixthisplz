import { defineConfig, devices } from "@playwright/test";

const port = 4173;
// The hub mode (e2e/hub.spec.ts) posts here. Without a hub, it falls back to this server's own protocol v1 endpoint.
// Set before the web server and the workers start, so the build and the tests read the same URL.
process.env.FIXTHISPLZ_HUB_ENDPOINT ??= `http://localhost:${port}/api/reports`;

export default defineConfig({
	testDir: "e2e",
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
	use: { baseURL: `http://localhost:${port}`, colorScheme: "light", trace: "retain-on-failure" },
	projects: [
		{
			name: "chromium",
			use: {
				...devices["Desktop Chrome"],
				// Real tab capture without a person to answer the prompt: getDisplayMedia() gets this tab at once.
				launchOptions: { args: ["--use-fake-ui-for-media-stream", "--auto-accept-this-tab-capture"] },
			},
		},
		{
			name: "firefox",
			use: {
				...devices["Desktop Firefox"],
				// No permission prompt: getDisplayMedia() shares the whole screen at once. Firefox captures it from the
				// display server, so on Linux it needs one even headless (CI runs under xvfb-run); without one it rejects
				// with NotFoundError and the widget says the screenshot could not be taken.
				launchOptions: { firefoxUserPrefs: { "media.navigator.permission.disabled": true } },
			},
		},
	],
	// The production build of the page (the npm dist through a bundler), with the protocol v1 endpoint of endpoint.js.
	webServer: {
		command: `vite build && vite preview --port ${port} --strictPort`,
		url: `http://localhost:${port}`,
		reuseExistingServer: !process.env.CI,
	},
});
