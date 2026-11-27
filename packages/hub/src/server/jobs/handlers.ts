import { backupHandlers } from "../backups.js";
import type { Config } from "../config.js";
import type { HubDatabase } from "../db/database.js";
import type { Log } from "../log.js";
import { emailHandler } from "../notify/email-job.js";
import { fanOutHandler } from "../notify/fan-out.js";
import type { Mailers } from "../notify/mailer.js";
import { webhookHandler } from "../notify/webhook-job.js";
import type { Resolve } from "../notify/webhook-url.js";
import { webhookCrypto } from "../notify/webhooks.js";
import { securityHandlers } from "../security.js";
import { jobSealer } from "./queue.js";
import { recurringHandlers } from "./recurring.js";
import type { JobHandlers } from "./worker.js";

/**
 * Every handler of the hub's queue: the daily maintenance, the secret's reseal and the screenshots' sealing, Back up now, the events' fan-out, the webhook deliveries (host names
 * resolved with `resolve`), and the e-mails through the mailer of the moment (`mailers`; one left queued while e-mail
 * is off fails). `main.ts` and the tests' `testApp()` build the worker with it.
 */
export function jobHandlers({
	db,
	config,
	mailers,
	resolve,
	log,
}: {
	db: HubDatabase;
	config: Config;
	mailers: Mailers;
	resolve: Resolve;
	log: Log;
}): JobHandlers {
	return {
		...recurringHandlers({ db, dataDir: config.dataDir, log }),
		...securityHandlers({ db, config, log }),
		...backupHandlers({ db, dataDir: config.dataDir, log }),
		"notify.fan_out": fanOutHandler({ db, config, mailers }),
		"webhook.deliver": webhookHandler({ db, config, crypto: webhookCrypto(config), resolve }),
		"email.send": emailHandler({ db, config, mailers, jobSealer: jobSealer(config) }),
	};
}
