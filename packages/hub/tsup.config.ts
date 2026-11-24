import { defineConfig } from "tsup";

// The server, as ESM for Node 24; its dependencies stay imports from node_modules. The dashboard is built by Vite.
export default defineConfig({
	entry: { main: "src/server/main.ts" },
	outDir: "dist/server",
	format: ["esm"],
	target: "node24",
	platform: "node",
	sourcemap: true,
	clean: true,
});
