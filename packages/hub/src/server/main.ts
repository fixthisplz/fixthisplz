import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { startSetup } from "./auth/setup.js";
import { ConfigError, loadConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { packageFolders } from "./folders.js";
import { logToStdout } from "./log.js";

const { migrations: migrationsFolder, ui: uiFolder } = packageFolders(import.meta.url);

try {
	const config = loadConfig(process.env);
	const db = openDatabase(config.dataDir, migrationsFolder);
	const setupCode = startSetup(db, logToStdout);
	const app = createApp({ db, migrationsFolder, config, log: logToStdout, setupCode, uiFolder });
	serve({ fetch: app.fetch, port: config.port }, ({ port }) => {
		logToStdout({ level: "info", message: "listening", port });
	});
} catch (error) {
	if (!(error instanceof ConfigError)) throw error;
	console.error(error.message);
	process.exit(1);
}
