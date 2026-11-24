/* The configuration the WordPress plugin prints as window.fixThisPlzConfig (plugin 1.2.0, includes/Frontend/Assets.php).
 * Every key is optional: the code reads each one defensively, as the plugin's JavaScript did. */

import type { CaptchaConfig } from "./lib/captcha.js";
import type { Labels } from "./lib/dom.js";

export interface ButtonConfig {
	iconType?: string;
	dashicon?: string;
	svgUrl?: string;
	shape?: string;
	label?: string;
	tooltip?: string;
}

export interface DialogConfig {
	title?: string;
	instructions?: string;
	privacyText?: string;
	privacyUrl?: string;
	allowScreenshot?: boolean;
	captureMethod?: "tab" | "dom";
	maskCapture?: boolean;
	askEmail?: boolean;
	formats?: string[];
}

export interface FixThisPlzConfig {
	/** Base URL of the plugin's REST namespace, ending with a slash; reports are posted to `${restUrl}reports`. */
	restUrl?: string;
	/** WordPress REST nonce, sent as X-WP-Nonce ('' for visitors who are not logged in). */
	nonce?: string;
	/** Plugin version, sent as plugin_version in the context. */
	version?: string;
	hideOnMobile?: boolean;
	mobileQuery?: string;
	collect?: { console?: boolean; network?: boolean };
	sensitiveSelectors?: unknown;
	button?: ButtonConfig;
	dialog?: DialogConfig;
	captcha?: CaptchaConfig;
	isLoggedIn?: boolean;
	/** Short description of the WordPress page, sent as wp_page in the context. */
	wpPage?: string;
	/** Every UI label, translated by the plugin. */
	i18n?: Labels;
}

declare global {
	interface Window {
		fixThisPlzConfig?: FixThisPlzConfig;
		/** Set once the loader has started: a second copy of it does nothing. */
		__fixThisPlzLoader?: boolean;
	}
}
