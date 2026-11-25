/* The site's masking setting, read from its hub when a report starts (reporter chunk: nothing runs at page load).
 * No cache here: the hub's answer carries a short max-age, and the browser's HTTP cache keeps it. */

import { type MaskingSettings, parseWidgetSettings } from "@fixthisplz/schema";
import type { WidgetConfig } from "../options.js";
import { timeoutSignal } from "./async.js";
import type { InternalRequestInit } from "./capture-fonts.js";

/** How long the widget waits for the hub before using its own rule. */
export const SETTINGS_TIMEOUT_MS = 3000;

/** The hub's setting from `settingsUrl`; the `masking` option's rule without one, or on any failure (network,
 * timeout, error status, invalid body). Never rejects. */
export async function readMasking(config: WidgetConfig): Promise<MaskingSettings> {
	if (!config.settingsUrl) return config.masking;
	try {
		// fixThisPlzInternal: the loader's fetch hook must not log the widget's own request.
		const init: InternalRequestInit = {
			credentials: "omit",
			signal: timeoutSignal(SETTINGS_TIMEOUT_MS),
			fixThisPlzInternal: true,
		};
		const response = await fetch(config.settingsUrl, init);
		const settings = response.ok ? parseWidgetSettings(await response.json()) : null;
		return settings ? settings.masking : config.masking;
	} catch {
		return config.masking;
	}
}
