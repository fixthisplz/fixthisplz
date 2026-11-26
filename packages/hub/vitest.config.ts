import { configDefaults, defineProject } from "vitest/config";

export default defineProject({
	// The schema package's source, so the tests do not need its build.
	resolve: {
		alias: [
			{ find: /^@fixthisplz\/schema$/, replacement: new URL("../schema/src/index.ts", import.meta.url).pathname },
		],
	},
	// e2e/ holds the Playwright tests (playwright.config.ts).
	test: { name: "hub", environment: "node", exclude: [...configDefaults.exclude, "e2e/**"] },
});
