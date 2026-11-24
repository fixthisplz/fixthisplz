import { defineConfig, devices } from "@playwright/test";

const port = 4173;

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
				// getDisplayMedia() resolves at once with a fake video (generated frames, not the tab's pixels).
				launchOptions: {
					firefoxUserPrefs: { "media.navigator.permission.disabled": true, "media.navigator.streams.fake": true },
				},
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
