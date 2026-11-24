/* Reporter entry point, loaded on demand by the loader: inspect, then dialog. One flow at a time. */

import { openDialog, type ReportDialog } from "./lib/dialog.js";
import { translator } from "./lib/i18n.js";
import { cancelInspect, focusInspect, inspect } from "./lib/inspector.js";
import { catalogs } from "./lib/messages.js";
import type { Diagnostics } from "./loader.js";
import type { WidgetConfig } from "./options.js";

/** What the loader hands to the reporter. */
export interface ReporterInput {
	config: WidgetConfig;
	/** Catalog language resolved by the loader. */
	language: string;
	diagnostics: Diagnostics;
}

let session: { dialog: ReportDialog | null } | null = null;

function end(): void {
	session = null;
	document.getElementById("fixthisplz-button")?.focus();
}

async function run({ config, language, diagnostics }: ReporterInput): Promise<void> {
	const t = translator(catalogs, language, config.messages);
	const options = { t, sensitiveSelectors: config.sensitiveSelectors };
	try {
		const target = await inspect(options);
		if (target === null || !session) {
			end();
			return;
		}
		session.dialog = openDialog({
			config,
			t,
			diagnostics,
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
export function open(input: ReporterInput): void {
	if (session) {
		if (session.dialog) {
			session.dialog.focus();
		} else {
			focusInspect();
		}
		return;
	}
	session = { dialog: null };
	run(input).catch((error: unknown) => console.warn("[fixthisplz]", error));
}

/** Ends the flow at once (destroy()): closes the dialog or cancels the picker. */
export function close(): void {
	const current = session;
	session = null;
	current?.dialog?.close();
	cancelInspect();
}
