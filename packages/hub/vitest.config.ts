import { configDefaults, defineProject } from "vitest/config";

export default defineProject({
	// The schema package's source, so the tests do not need its build.
	resolve: {
		alias: [
			{ find: /^@fixthisplz\/schema$/, replacement: new URL("../schema/src/index.ts", import.meta.url).pathname },
		],
	},
	test: {
		name: "hub",
		environment: "node",
		// e2e/ holds the Playwright tests (playwright.config.ts).
		exclude: [...configDefaults.exclude, "e2e/**"],
		// Vitest empties CSS imports, `?raw` ones too; the dashboard reads the widget's palettes from its stylesheet.
		css: { include: [/widget\/src\/styles\/reporter\.css/] },
		// Each account costs Better Auth's fixed scrypt (hash, then verify at sign-in): a test with several accounts
		// takes ~2.5 s alone and up to ~10 s when the whole suite loads every core, past Vitest's default 5 s.
		testTimeout: 30_000,
	},
});
