import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { startSetup } from "./auth/setup.js";
import { ConfigError, loadConfig } from "./config.js";
import { openDatabase } from "./db/database.js";
import { packageFolders } from "./folders.js";
import { createLater } from "./http/later.js";
import { jobHandlers } from "./jobs/handlers.js";
import { ensureRecurring } from "./jobs/recurring.js";
import { createWorker } from "./jobs/worker.js";
import { logToStdout } from "./log.js";
import { createMailers } from "./notify/mailer.js";
import { systemResolve } from "./notify/webhook-url.js";

const { migrations: migrationsFolder, ui: uiFolder } = packageFolders(import.meta.url);

try {
	const config = loadConfig(process.env);
	const db = openDatabase(config.dataDir, migrationsFolder);
	const setupCode = startSetup(db, logToStdout);
	const mailers = createMailers({ db, config, log: logToStdout });
	if (config.allowLocalWebhooks) logToStdout({ level: "warn", message: "local webhooks allowed" });
	const handlers = jobHandlers({ db, config, mailers, resolve: systemResolve });
	const worker = createWorker({
		db,
		handlers,
		log: logToStdout,
		now: () => new Date(),
		random: Math.random,
	});
	const later = createLater(logToStdout);
	const app = createApp({
		db,
		migrationsFolder,
		config,
		log: logToStdout,
		setupCode,
		uiFolder,
		mailers,
		queue: worker,
		handlers,
		resolve: systemResolve,
		later,
	});
	ensureRecurring(db, new Date());
	worker.start();
	const server = serve({ fetch: app.fetch, port: config.port }, ({ port }) => {
		logToStdout({ level: "info", message: "listening", port });
	});
	// No new connection, then the jobs in flight and the work started after an answer finish (spec §10.3); then the connections browsers keep alive are cut,
	// or they would keep the process running, and the database closes.
	const shutDown = async (signal: NodeJS.Signals) => {
		logToStdout({ level: "info", message: "stopping", signal });
		server.close();
		await Promise.all([worker.stop(), later.settled()]);
		(server as Server).closeAllConnections();
		db.$client.close();
	};
	process.once("SIGTERM", shutDown);
	process.once("SIGINT", shutDown);
} catch (error) {
	if (!(error instanceof ConfigError)) throw error;
	console.error(error.message);
	process.exit(1);
}
