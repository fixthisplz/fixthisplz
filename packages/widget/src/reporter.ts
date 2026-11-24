/* Reporter entry point, loaded on demand by loader.js: inspect, then dialog. One flow at a time. */

import type { FixThisPlzConfig } from "./config.js";
import { openDialog, type ReportDialog } from "./lib/dialog.js";
import { inspect } from "./lib/inspector.js";

let session: { dialog: ReportDialog | null } | null = null;

function end(): void {
	session = null;
	const button = document.getElementById("fixthisplz-button");
	if (button) {
		button.focus();
	}
}

async function run(config: FixThisPlzConfig): Promise<void> {
	const options = {
		labels: config.i18n || {},
		sensitiveSelectors: Array.isArray(config.sensitiveSelectors) ? config.sensitiveSelectors : [],
	};
	try {
		const target = await inspect(options);
		if (target === null) {
			end();
			return;
		}
		// open() set the session, and only end() clears it.
		(session as { dialog: ReportDialog | null }).dialog = openDialog({
			config,
			element: target === "page" ? null : target,
			onRetakeElement: () => inspect(options),
			onClose: end,
		});
	} catch (error) {
		end();
		throw error;
	}
}

/** Starts the flow; a second call while it is open only brings it back into focus. Returns immediately. */
export function open(config: FixThisPlzConfig | null | undefined): void {
	if (session) {
		if (session.dialog) {
			session.dialog.focus();
		} else {
			inspect({}); // already active: refocuses the instruction bar
		}
		return;
	}
	session = { dialog: null };
	run(config || {}).catch((error: unknown) => console.warn("[fixthisplz]", error));
}
