import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The dashboard, built into dist/ui for the server to serve. In development, `vite` serves it and proxies the
// API to a hub started on its default port (`PORT`, 3000), so the session cookie stays same-origin. The trailing
// slash keeps the dashboard's own `api.ts` module out of the proxy.
export default defineConfig({
	root: "src/ui",
	plugins: [react()],
	server: { proxy: { "/api/": "http://localhost:3000" } },
	build: { outDir: "../../dist/ui", emptyOutDir: true },
});
