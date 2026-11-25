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

// ?mode=hub posts to this URL: a project's endpoint, copied from the hub's Widget topic. Read when the page is built.
const hubEndpoint = process.env.FIXTHISPLZ_HUB_ENDPOINT ?? "";

export default defineConfig({
	plugins: [endpoint],
	define: {
		__FIXTHISPLZ_HUB_ENDPOINT__: JSON.stringify(hubEndpoint),
		// The same project's widget settings (its masking setting), beside its endpoint: …/reports → …/widget-settings.
		__FIXTHISPLZ_HUB_SETTINGS__: JSON.stringify(hubEndpoint.replace(/\/reports$/, "/widget-settings")),
	},
});
