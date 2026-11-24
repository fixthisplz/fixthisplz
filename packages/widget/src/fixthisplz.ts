/* The public API (spec 6.1). Nothing runs on import: init() starts the widget, destroy() undoes it. */

import { type Loader, startLoader } from "./loader.js";
import { type FixThisPlzOptions, resolveOptions } from "./options.js";

let loader: Loader | null = null;

/** What the UI needs: shadow roots, and constructed stylesheets adopted by them (lib/styles.ts). */
const supported = (): boolean =>
	typeof Element.prototype.attachShadow === "function" &&
	typeof CSSStyleSheet === "function" &&
	typeof CSSStyleSheet.prototype.replaceSync === "function" &&
	typeof ShadowRoot === "function" &&
	"adoptedStyleSheets" in ShadowRoot.prototype;

export const FixThisPlz = {
	/**
	 * Validates the options, then installs the console and network buffers and adds the button.
	 * @throws TypeError when an option is wrong, or when the widget is already started (call destroy() first).
	 * @throws Error when the browser lacks Shadow DOM or constructable stylesheets; nothing is patched then.
	 */
	init(options: FixThisPlzOptions): void {
		if (loader) {
			throw new TypeError("FixThisPlz.init(): already started; call FixThisPlz.destroy() first.");
		}
		const config = resolveOptions(options, document.baseURI);
		if (!supported()) {
			throw new Error(
				"FixThisPlz.init(): this browser lacks Shadow DOM or constructable stylesheets (Chrome 73+, Firefox 101+, Safari 16.4+).",
			);
		}
		loader = startLoader(config);
	},

	/** Starts a report, as a click on the button does (for example from your own button with `button: false`). */
	open(): void {
		if (!loader) {
			throw new Error("FixThisPlz.open(): call FixThisPlz.init() first.");
		}
		loader.open();
	},

	/** Removes the widget and restores console, fetch and XMLHttpRequest. init() may then run again. */
	destroy(): void {
		loader?.stop();
		loader = null;
	},
};
