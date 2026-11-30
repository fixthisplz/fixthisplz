import { defineConfig } from "vite";
import { reportEndpoint } from "./endpoint.js";

/** The protocol v1 endpoint of endpoint.js at /api/reports, on `vite` (dev) and `vite preview` (end-to-end tests). */
const endpoint = {
	name: "fixthisplz-report-endpoint",
	configureServer(server) {
		server.middlewares.use("/api/reports", reportEndpoint);
	},
	configurePreviewServer(server) {
		server.middlewares.use("/api/reports", reportEndpoint);
	},
};

export default defineConfig({
	plugins: [endpoint],
});
