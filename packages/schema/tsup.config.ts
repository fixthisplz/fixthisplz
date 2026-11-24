import { defineConfig } from "tsup";

// Readable ESM for npm (spec 6.5): bundlers minify for their users. Declarations come from tsc
// (see the build script): tsup's own `dts` needs the TypeScript compiler API, which TypeScript 7 no longer ships.
export default defineConfig({
	entry: ["src/index.ts"],
	format: ["esm"],
	minify: false,
	clean: true,
});
