import { defineConfig } from "tsup";

// Readable ESM for npm (spec 6.5): bundlers minify for their users. Each dynamic import() becomes its own chunk
// (spec 6.3): reporter (picker, dialog, context, captcha), annotate-editor, capture (DOM reconstruction; it imports
// modern-screenshot, a dependency left to the user's bundler). Declarations come from tsc (see the build script):
// tsup's own `dts` needs the TypeScript compiler API, which TypeScript 7 no longer ships.
export default defineConfig({
	entry: ["src/index.ts"],
	format: ["esm"],
	splitting: true,
	minify: false,
	clean: true,
});
