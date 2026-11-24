import { readFileSync } from "node:fs";
import { defineProject } from "vitest/config";

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")) as { version: string };

export default defineProject({
	// Same as tsup.config.ts: the package version, and SVG files as text.
	define: { __WIDGET_VERSION__: JSON.stringify(version) },
	plugins: [
		{
			name: "svg-as-text",
			enforce: "pre",
			load: (id) => (id.endsWith(".svg") ? `export default ${JSON.stringify(readFileSync(id, "utf8"))};` : null),
		},
	],
	// The schema package's source, so the tests do not need its build.
	resolve: {
		alias: [
			{ find: /^@fixthisplz\/schema$/, replacement: new URL("../schema/src/index.ts", import.meta.url).pathname },
		],
	},
	test: { name: "widget", environment: "node" },
});
