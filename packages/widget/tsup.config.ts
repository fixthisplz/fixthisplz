import { readFileSync } from "node:fs";
import { defineConfig, type Options } from "tsup";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

// Each dynamic import() becomes its own chunk (spec 6.3): reporter (picker, dialog, context, captcha),
// annotate-editor, capture (DOM reconstruction, which imports modern-screenshot). Declarations come from tsc (see the
// build script): tsup's own `dts` needs the TypeScript compiler API, which TypeScript 7 no longer ships.
const common: Options = {
	entry: ["src/index.ts"],
	format: ["esm"],
	splitting: true,
	define: { __WIDGET_VERSION__: JSON.stringify(version) },
	loader: { ".svg": "text", ".css": "text" },
};

export default defineConfig([
	// npm (spec 6.5): readable ESM; bundlers minify for their users. modern-screenshot and @fixthisplz/schema stay
	// imports, resolved by the user's bundler. The CDN build has its own folder, cleaned by its own config.
	{ ...common, outDir: "dist", minify: false, clean: ["!cdn/**"] },
	// CDN (spec 6.5): minified ESM for <script type="module">, with its dependencies bundled since a page has no
	// bundler; the chunks load from the same folder.
	{ ...common, outDir: "dist/cdn", minify: true, clean: true, noExternal: ["@fixthisplz/schema", "modern-screenshot"] },
]);
