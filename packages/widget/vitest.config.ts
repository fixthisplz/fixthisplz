import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defineProject } from "vitest/config";

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")) as { version: string };

export default defineProject({
	// Same as tsup.config.ts: the package version, and SVG and CSS files as text.
	define: { __WIDGET_VERSION__: JSON.stringify(version) },
	plugins: [
		{
			// A CSS id would go through Vite's CSS pipeline (empty in tests): CSS gets a virtual id of its own.
			name: "svg-and-css-as-text",
			enforce: "pre",
			resolveId: (source, importer) =>
				source.endsWith(".css") && importer
					? `\0${fileURLToPath(new URL(source, pathToFileURL(importer)))}.text`
					: null,
			load(id) {
				const file = id.startsWith("\0") && id.endsWith(".css.text") ? id.slice(1, -".text".length) : id;
				return /\.(svg|css)$/.test(file) ? `export default ${JSON.stringify(readFileSync(file, "utf8"))};` : null;
			},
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
