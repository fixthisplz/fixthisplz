import { defineProject } from "vitest/config";

export default defineProject({
	// The schema package's source, so the tests do not need its build.
	resolve: {
		alias: [
			{ find: /^@fixthisplz\/schema$/, replacement: new URL("../schema/src/index.ts", import.meta.url).pathname },
		],
	},
	test: { name: "hub", environment: "node" },
});
