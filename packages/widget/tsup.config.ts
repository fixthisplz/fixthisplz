import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

// Readable ESM for npm (spec 6.5): bundlers minify for their users. Each dynamic import() becomes its own chunk
// (spec 6.3): reporter (picker, dialog, context, captcha), annotate-editor, capture (DOM reconstruction; it imports
// modern-screenshot, a dependency left to the user's bundler, like @fixthisplz/schema). Declarations come from tsc
// (see the build script): tsup's own `dts` needs the TypeScript compiler API, which TypeScript 7 no longer ships.
export default defineConfig({
	entry: ["src/index.ts"],
	format: ["esm"],
	splitting: true,
	minify: false,
	clean: true,
	define: { __WIDGET_VERSION__: JSON.stringify(version) },
	loader: { ".svg": "text", ".css": "text" },
});
