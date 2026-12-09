/* The site's settings, read from its hub once per page by the hub-settings chunk. No cache here: the hub's answer
 * carries a short max-age, and the browser's HTTP cache keeps it. */

import { parseWidgetSettings, type WidgetSettings } from "@fixthisplz/schema";
import { timeoutSignal } from "./async.js";
import type { InternalRequestInit } from "./capture-fonts.js";

/** How long the widget waits for the hub before using the init() options alone. */
export const SETTINGS_TIMEOUT_MS = 3000;

/** The hub's answer at settingsUrl, checked by parseWidgetSettings (invalid parts dropped); `{}` on any failure
 * (network, timeout, error status, invalid body), so the init() options apply. Never rejects. */
export async function readSettings(settingsUrl: string): Promise<Partial<WidgetSettings>> {
	try {
		// fixThisPlzInternal: the loader's fetch hook must not log the widget's own request.
		const init: InternalRequestInit = {
			credentials: "omit",
			signal: timeoutSignal(SETTINGS_TIMEOUT_MS),
			fixThisPlzInternal: true,
		};
		const response = await fetch(settingsUrl, init);
		return response.ok ? parseWidgetSettings(await response.json()) : {};
	} catch {
		return {};
	}
}
