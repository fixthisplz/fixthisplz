/* Reporter entry point, loaded on demand by the loader: inspect, then dialog, both in the widget's shadow root.
 * One flow at a time. */

import { openDialog, type ReportDialog, type UnsentText } from "./lib/dialog.js";
import { translator } from "./lib/i18n.js";
import { cancelInspect, focusInspect, inspect } from "./lib/inspector.js";
import { catalogs } from "./lib/messages.js";
import { readMasking } from "./lib/settings.js";
import { adoptStyles } from "./lib/styles.js";
import type { Diagnostics } from "./loader.js";
import type { WidgetConfig } from "./options.js";
import css from "./styles/reporter.css";

/** What the loader hands to the reporter. */
export interface ReporterInput {
	config: WidgetConfig;
	/** Catalog language resolved by the loader. */
	language: string;
	diagnostics: Diagnostics;
	/** The widget's shadow root. */
	ui: ShadowRoot;
}

let session: { dialog: ReportDialog | null } | null = null;
// Text of a dialog closed without sending, put back in the next one. In memory only: it never outlives the page.
let unsent: UnsentText | null = null;

/** Ends the flow; the focus goes back to the button (in the shadow root: document.getElementById cannot see it). */
function end(ui: ShadowRoot): void {
	session = null;
	ui.getElementById("fixthisplz-button")?.focus();
}

async function run({ config, language, diagnostics, ui }: ReporterInput): Promise<void> {
	const t = translator(catalogs, language, config.messages);
	const options = { t, ui, sensitiveSelectors: config.sensitiveSelectors };
	// Read while the visitor picks an element: usually settled by then, at most SETTINGS_TIMEOUT_MS later.
	const reading = readMasking(config);
	try {
		const target = await inspect(options);
		const masking = target === null ? null : await reading;
		if (masking === null || !session) {
			end(ui);
			return;
		}
		session.dialog = openDialog({
			config,
			t,
			ui,
			diagnostics,
			masking,
			element: target === "page" ? null : target,
			onRetakeElement: () => inspect(options),
			unsent,
			onClose: (text) => {
				unsent = text;
				end(ui);
			},
		});
	} catch (error) {
		end(ui);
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
	adoptStyles(input.ui, css);
	run(input).catch((error: unknown) => console.warn("[fixthisplz]", error));
}

/** Ends the flow at once (destroy()): closes the dialog or cancels the picker, and forgets the unsent text. */
export function close(): void {
	const current = session;
	session = null;
	current?.dialog?.close();
	cancelInspect();
	unsent = null;
}
