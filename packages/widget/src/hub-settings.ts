/* Hub settings chunk (spec 2026-12-09 §3 to §5), loaded by init() only when settingsUrl is set: the settings read once
 * per page, merged under the page's own options, the appearance as --ftp-* properties, the display mode, the review
 * link and the reveal memory. */

import { type AppearanceSettings, DEFAULT_APPEARANCE, DEFAULT_DISPLAY, type WidgetSettings } from "@fixthisplz/schema";
import { readSettings } from "./lib/settings.js";
import { adoptStyles } from "./lib/styles.js";
import type { WidgetConfig } from "./options.js";

const DAY_MS = 86_400_000;

/** What the loader does for the hub's display mode and review link. */
export interface WidgetActions {
	/** Starts a report. */
	open(): void;
	/** Shows the button (nothing with `button: false`). */
	show(): void;
}

/** The hub's answer, ready for the loader. */
export interface Hub {
	/** The init() options with the hub's values in what the page left unset. */
	config: WidgetConfig;
	/** Applies the appearance to the widget's shadow root, shows the button per the display mode and watches the
	 * address for the review link. Returns what stops watching. */
	start(ui: ShadowRoot, actions: WidgetActions): () => void;
}

/**
 * The page's options win (decision 1): the hub fills in only the fields the page left unset. Masking is the exception
 * kept from 0.1.0: the hub's setting wins over the `masking` option, which applies when the hub sends none.
 */
export function withHub(config: WidgetConfig, settings: Partial<WidgetSettings>): WidgetConfig {
	const hub = settings.appearance ?? {};
	const page = config.button;
	return {
		...config,
		masking: settings.masking ?? config.masking,
		theme: config.theme ?? hub.theme,
		button: page && {
			position: page.position ?? hub.position,
			label: page.label ?? hub.label,
			icon: page.icon ?? hub.icon, // a built-in name only: parseWidgetSettings drops anything else
		},
	};
}

/** Black or white, whichever contrasts more with the colour `#rrggbb` (WCAG 2 relative luminance). */
function textOn(color: string): string {
	const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
		const c = Number.parseInt(color.slice(i, i + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
	// White wins when 1.05 / (L + 0.05) > (L + 0.05) / 0.05.
	return (luminance + 0.05) ** 2 < 0.0525 ? "#fff" : "#000";
}

/**
 * The hub's appearance as a `:host` rule of --ftp-* properties; empty when the hub sends none. Every value was checked
 * by parseWidgetSettings (`#rrggbb` colours, integers in their bounds), so nothing else can reach the CSS. A `:host`
 * rule loses against the page's own rules on `fixthisplz-widget`: the page's CSS still wins.
 */
export function appearanceCss(appearance: AppearanceSettings): string {
	const { buttonSize, accentColor, radius } = appearance;
	// Unset, the button follows the accent in CSS; the hub's button colour is its own (default) colour instead.
	const buttonColor = appearance.buttonColor ?? (accentColor && DEFAULT_APPEARANCE.buttonColor);
	const properties: Array<[string, string | number | undefined]> = [
		["button-size", buttonSize && `${buttonSize}px`],
		["button-bg", buttonColor],
		["button-fg", buttonColor && textOn(buttonColor)],
		["accent", accentColor],
		["accent-fg", accentColor && textOn(accentColor)],
		["radius", radius !== undefined ? `${radius}px` : undefined],
	];
	const declarations = properties
		.filter(([, value]) => value !== undefined)
		.map(([name, value]) => `--ftp-${name}:${value}`);
	return declarations.length ? `:host{${declarations.join(";")}}` : "";
}

/** Removes the review link (`?<name>` or `#<name>`) from the address; true when it was there. The parameter's value is
 * never read, and the other parameters are kept as they were written. */
function takeReviewLink(name: string): boolean {
	const params = location.search.slice(1).split("&");
	const kept = params.filter((param) => param.split("=")[0] !== name);
	const inHash = location.hash === `#${name}`;
	if (kept.length === params.length && !inHash) return false;
	const search = kept.join("&");
	history.replaceState(
		history.state,
		"",
		`${location.pathname}${search && `?${search}`}${inHash ? "" : location.hash}`,
	);
	return true;
}

/** Reads the settings once; never rejects (on failure, the init() options alone apply). */
export async function readHub(config: WidgetConfig, settingsUrl: string): Promise<Hub> {
	const settings = await readSettings(settingsUrl);
	const display = { ...DEFAULT_DISPLAY, ...settings.display };
	const css = appearanceCss(settings.appearance ?? {});
	// The project's public key, from …/projects/<publicKey>/widget-settings.
	const path = new URL(settingsUrl).pathname.split("/");
	const revealKey = `fixthisplz:reveal:${path[path.length - 2]}`;

	return {
		config: withHub(config, settings),
		start(ui, { open, show }) {
			if (css) adoptStyles(ui, css);
			let revealed = false;
			try {
				revealed = Number(localStorage.getItem(revealKey)) > Date.now();
			} catch {} // no storage: only the memory is lost
			if (display.mode === "always" || (display.mode === "reveal" && revealed)) show();
			// Removed before open(), so the address the report sends no longer has the link.
			const check = (): void => {
				if (!takeReviewLink(display.linkName)) return;
				if (display.mode === "reveal") {
					try {
						localStorage.setItem(revealKey, String(Date.now() + display.revealDays * DAY_MS));
					} catch {}
					show();
				}
				open();
			};
			check();
			addEventListener("hashchange", check);
			return () => removeEventListener("hashchange", check);
		},
	};
}
