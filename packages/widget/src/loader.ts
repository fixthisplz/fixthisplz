/* Entry layer (spec 6.3), started by init(): the console and network buffers, the <fixthisplz-widget> host with its
 * shadow root and the button (spec 6.2), the hub-settings chunk when settingsUrl is set (spec 2026-12-09 §3), and the
 * reporter chunk loaded on the first open. stop() puts back everything
 * it patched and removes what it added. */

import { BUTTON_ICONS } from "@fixthisplz/schema";
import defaultIcon from "../../../brand/svg/icons/icon-widget-currentcolor.svg";
import type { Hub } from "./hub-settings.js";
import { loaderMessages, resolveLanguage, translator } from "./lib/i18n.js";
import { adoptStyles } from "./lib/styles.js";
import type { WidgetConfig } from "./options.js";
import css from "./styles/host.css";

type Entry = Record<string, unknown>;
type Xhr = XMLHttpRequest & { __fixthisplz?: { method: unknown; url: unknown; aborted?: boolean } };

/** What the buffers collected since init(), shared with the dialog. */
export interface Diagnostics {
	console: Entry[];
	network: Entry[];
}

/** The started widget. */
export interface Loader {
	/** Starts the report flow (loads the reporter chunk the first time). */
	open(): void;
	/** Restores console, fetch and XHR, removes the button and closes the reporter. */
	stop(): void;
}

const LIMIT = 20;
/** The custom element that holds the whole UI in its open shadow root. */
const HOST_TAG = "fixthisplz-widget";

/** Code points a buffered text keeps. The buffers hold raw values: the site's masking rule is only known when a
 * report is built (config.masking, the hub's once read), and is applied then. */
export const RAW_MAX = 4096;
const SEPARATOR = /[\s&?/#=]/;

/** s, or its first RAW_MAX code points without the trailing piece they would split (a word, a value), so that
 * masking at report time never sees, and can never reveal, a fragment of a token. */
export function cut(s: string): string {
	const points = Array.from(s.slice(0, RAW_MAX * 2));
	if (points.length <= RAW_MAX && s.length <= RAW_MAX * 2) return s;
	const head = points.slice(0, RAW_MAX).join("");
	let end = head.length;
	while (end > 0 && !SEPARATOR.test(head.charAt(end - 1))) end--;
	return head.slice(0, end);
}

/** Absolute, like the page's own request. */
function url(u: unknown): string {
	try {
		return cut(new URL(String(u), location.href).href);
	} catch {
		return cut(String(u));
	}
}

function push(list: Entry[], entry: Entry): void {
	entry.at = new Date().toISOString();
	list.push(entry);
	if (list.length > LIMIT) list.shift();
}

function describe(a: unknown): string {
	if (a instanceof Error) return `${a.name}: ${a.message}`;
	if (typeof a === "string") return a;
	try {
		return JSON.stringify(a);
	} catch {}
	try {
		return String(a);
	} catch {
		return "[unserializable]";
	}
}

/** Origin and path of a URL, to recognise requests to the endpoint whatever their query. Page requests resolve
 * against the current address; the endpoint is already absolute (resolved once by init()). */
const place = (u: unknown): string => {
	const p = new URL(String(u), location.href);
	return p.origin + p.pathname;
};

/** Installs the buffers; returns them with the function that removes every patch. */
export function collectDiagnostics(config: WidgetConfig): { diagnostics: Diagnostics; restore: () => void } {
	const w = window;
	const diagnostics: Diagnostics = { console: [], network: [] };
	const undo: Array<() => void> = [];
	const own = "endpoint" in config.submit ? place(config.submit.endpoint) : "";

	/* Never throws into the page; parts joined like console output. */
	function addConsole(level: string, parts: ArrayLike<unknown>): void {
		try {
			push(diagnostics.console, { level, message: cut(Array.from(parts, describe).join(" ")) });
		} catch {}
	}

	function addNetwork(method: unknown, target: unknown, status: number): void {
		try {
			if (own && place(target) === own) return;
			push(diagnostics.network, {
				method: String(method || "GET")
					.toUpperCase()
					.slice(0, 16),
				url: url(target),
				status,
			});
		} catch {}
	}

	/** Replaces target[key] with patched; the undo puts the original back unless someone patched over us since. */
	function patch<T extends object, K extends keyof T>(target: T, key: K, patched: T[K]): void {
		const original = target[key];
		target[key] = patched;
		undo.push(() => {
			if (target[key] === patched) target[key] = original;
		});
	}

	function listen<K extends keyof WindowEventMap>(type: K, listener: (event: WindowEventMap[K]) => void): void {
		w.addEventListener(type, listener);
		undo.push(() => w.removeEventListener(type, listener));
	}

	if (config.collect.console) {
		let busy = false;
		for (const level of ["error", "warn"] as const) {
			const original = console[level];
			if (typeof original !== "function") continue;
			patch(console, level, function (this: Console, ...args: unknown[]) {
				if (!busy) {
					busy = true;
					addConsole(level, args);
					busy = false;
				}
				return original.apply(this, args);
			});
		}
		listen("error", (e) => {
			if (e.target && e.target !== w) return;
			const where = e.filename ? ` (${e.filename}:${e.lineno})` : "";
			addConsole("error", [(e.message || "Script error") + where]);
		});
		listen("unhandledrejection", (e) => {
			addConsole("error", ["Unhandled rejection:", e.reason]);
		});
	}

	if (config.collect.network) {
		if (typeof w.fetch === "function") {
			const nativeFetch = w.fetch;
			patch(w, "fetch", function (this: unknown, ...args: Parameters<typeof fetch>) {
				const [input, init] = args;
				const promise = nativeFetch.apply(this, args);
				if (init && "fixThisPlzInternal" in init && init.fixThisPlzInternal) return promise;
				try {
					const request: Partial<Request> | null = input instanceof URL || typeof input === "string" ? null : input;
					const target = typeof input === "string" ? input : request?.url || String(input);
					const method = init?.method || request?.method || "GET";
					promise.then(
						(r) => {
							if (r && r.status >= 400) addNetwork(method, target, r.status);
						},
						(err: unknown) => {
							if (!/^(Abort|Timeout)Error$/.test(String((err as Error | null)?.name))) addNetwork(method, target, 0);
						},
					);
				} catch {}
				return promise;
			});
		}
		if (w.XMLHttpRequest) {
			const proto: Xhr = w.XMLHttpRequest.prototype;
			const nativeOpen = proto.open;
			const nativeSend = proto.send;
			patch(proto, "open", function (this: Xhr, ...args: unknown[]) {
				this.__fixthisplz = { method: args[0], url: args[1] };
				return Reflect.apply(nativeOpen, this, args);
			} as Xhr["open"]);
			patch(proto, "send", function (this: Xhr, ...args: Parameters<XMLHttpRequest["send"]>) {
				const info = this.__fixthisplz;
				if (info) {
					this.addEventListener("abort", () => {
						info.aborted = true;
					});
					this.addEventListener("loadend", () => {
						if (!info.aborted && (this.status >= 400 || this.status === 0))
							addNetwork(info.method, info.url, this.status);
					});
				}
				return nativeSend.apply(this, args);
			});
		}
	}

	return {
		diagnostics,
		restore: () => {
			for (const fn of undo) fn();
		},
	};
}

/** The icon of the button, in slot (its fallback content): a built-in icon (its chunk is loaded; the button stays
 * hidden meanwhile), SVG markup inline (it follows the button's color), anything else as an image URL. */
function addIcon(button: HTMLButtonElement, slot: HTMLSlotElement, icon: string): void {
	if (icon !== "fixthisplz" && (BUTTON_ICONS as readonly string[]).includes(icon)) {
		button.hidden = true;
		import("./icons.js")
			.then((m) => slot.appendChild(m.builtInIcon(icon as Parameters<typeof m.builtInIcon>[0])))
			.catch(() => {}) // the button still works without its icon
			.then(() => {
				button.hidden = false;
			});
	} else if (icon.trimStart().startsWith("<svg") || icon === "fixthisplz") {
		slot.innerHTML = icon === "fixthisplz" ? defaultIcon : icon;
		const svg = slot.querySelector("svg");
		svg?.querySelector("title")?.remove(); // the button has its own name and tooltip
		svg?.removeAttribute("role");
		svg?.removeAttribute("aria-label");
		svg?.setAttribute("aria-hidden", "true");
		svg?.setAttribute("focusable", "false");
	} else {
		const img = document.createElement("img");
		img.alt = "";
		img.src = icon;
		slot.appendChild(img);
	}
}

export function startLoader(initial: WidgetConfig): Loader {
	let config = initial;
	const language = resolveLanguage(config.locale);
	const t = translator(loaderMessages, language, config.messages);
	const { diagnostics, restore } = collectDiagnostics(config);
	let reporter: typeof import("./reporter.js") | null = null;
	let loading = false;
	let stopped = false;
	let host: HTMLElement | null = null;
	let ui: ShadowRoot | null = null;
	let button: HTMLButtonElement | null = null;
	let warned = false;
	// With settingsUrl, the widget waits for the hub's answer (spec §3): no button, and open() is queued until then.
	let hub: Hub | undefined;
	let waiting = Boolean(config.settingsUrl);
	let queued = false;
	let unwatch: (() => void) | undefined;
	const label = (): string => (config.button || undefined)?.label || t("buttonLabel");

	function busy(on: boolean): void {
		if (!button) return;
		button.disabled = on;
		button.title = on ? t("loading") : label();
		if (on) button.setAttribute("aria-busy", "true");
		else button.removeAttribute("aria-busy");
	}

	function open(): void {
		if (waiting) {
			queued = true;
			return;
		}
		const shadow = mount();
		if (reporter) {
			reporter.open({ config, language, diagnostics, ui: shadow });
			return;
		}
		if (loading) return;
		loading = true;
		busy(true);
		import("./reporter.js")
			.then((m) => {
				if (stopped) return;
				reporter = m;
				m.open({ config, language, diagnostics, ui: shadow });
			})
			.catch(() => {
				if (!warned) {
					warned = true;
					console.warn(`[fixthisplz] ${t("errorLoad")}`);
				}
			})
			.then(() => {
				loading = false;
				busy(false);
			});
	}

	/** Adds the button, once; nothing with `button: false`. */
	function show(): void {
		const options = config.button;
		if (button || !options) return;
		const node = document.createElement("button");
		node.id = "fixthisplz-button";
		node.type = "button";
		node.title = label();
		node.setAttribute("part", "button");
		node.setAttribute("aria-label", label());
		node.setAttribute("data-fixthisplz-ui", "");
		node.setAttribute("data-position", options.position || "bottom-right");
		const slot = document.createElement("slot");
		slot.name = "icon"; // the page's own icon element goes there; the option or default icon is the fallback
		addIcon(node, slot, options.icon || "fixthisplz");
		node.appendChild(slot);
		node.addEventListener("click", open);
		button = node;
		mount().appendChild(node);
	}

	/** The host (marked as widget UI: the picker and the screenshot skip it) and its shadow root, made once. */
	function mount(): ShadowRoot {
		if (ui) return ui;
		host = document.createElement(HOST_TAG); // a valid custom element name: attachShadow() needs no definition
		host.setAttribute("data-fixthisplz-ui", "");
		if (config.theme) host.setAttribute("data-theme", config.theme); // read by reporter.css
		ui = host.attachShadow({ mode: "open" });
		adoptStyles(ui, css);
		document.body.appendChild(host);
		return ui;
	}

	/** Mounts the widget once the page (and the hub, with settingsUrl) is ready. */
	function begin(): void {
		waiting = false;
		const shadow = mount();
		if (hub) unwatch = hub.start(shadow, { open, show });
		else show();
		if (queued) open();
	}

	/** On DOMContentLoaded or after the hub's answer. A failure must not leave the page patched. */
	function beginLater(): void {
		try {
			begin();
		} catch (error) {
			restore();
			console.error("[fixthisplz] The widget could not start; console, fetch and XMLHttpRequest are restored.", error);
		}
	}

	const whenReady = (): void => {
		if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", beginLater);
		else beginLater();
	};

	if (config.settingsUrl) {
		const settingsUrl = config.settingsUrl;
		import("./hub-settings.js")
			.then((m) => m.readHub(config, settingsUrl))
			.then(
				(answer) => {
					hub = answer;
					config = answer.config;
				},
				() => {}, // the chunk did not load: the init() options alone apply
			)
			.then(() => {
				if (!stopped) whenReady();
			});
	} else if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", beginLater);
	} else {
		try {
			begin();
		} catch (error) {
			restore(); // init() rethrows: destroy() will not be there to undo the patches
			throw error;
		}
	}

	return {
		open,
		stop() {
			stopped = true;
			restore();
			document.removeEventListener("DOMContentLoaded", beginLater);
			unwatch?.();
			host?.remove();
			reporter?.close();
		},
	};
}
