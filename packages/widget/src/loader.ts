/* FixThisPlz loader: diagnostics buffers + button. Runs once, when the package is imported. */
import type { FixThisPlzConfig } from "./config.js";

type Entry = Record<string, unknown>;
type Xhr = XMLHttpRequest & { __fixthisplz?: { method: unknown; url: unknown; aborted?: boolean } };

function start(): void {
	const w = window;
	const cfg: FixThisPlzConfig | undefined = w.fixThisPlzConfig;
	if (!cfg || w.__fixThisPlzLoader) return;
	if (cfg.hideOnMobile && w.matchMedia?.(String(cfg.mobileQuery)).matches) return;
	w.__fixThisPlzLoader = true;

	const LIMIT = 20;
	const collect = cfg.collect || {};
	const key = Symbol.for("fixthisplz.diagnostics");
	const g = globalThis as Record<symbol, { console: Entry[]; network: Entry[] } | undefined>; // shared with lib/dialog
	const store = g[key] || { console: [], network: [] };
	g[key] = store;
	const ownUrl = String(cfg.restUrl || "");

	/* Mirror of lib/redact.js: same rules, same order, truncation last. */
	function text(s: unknown, max: number): string {
		const out = String(s)
			.replace(/\bBearer\s+\S+/gi, "Bearer [token]")
			.replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*/g, "[token]")
			.replace(
				/[\p{L}\p{N}\p{Mn}\p{Mc}\p{Pc}.+%-]{1,64}@[\p{L}\p{N}\p{Mn}\p{Mc}\p{Pc}-]{1,63}(?:\.[\p{L}\p{N}\p{Mn}\p{Mc}\p{Pc}-]{1,63}){1,20}/gu,
				"[email]",
			)
			.replace(/[A-Za-z0-9_-]{32,}/g, "[token]");
		return Array.from(out).slice(0, max).join("");
	}

	function url(u: unknown): string {
		let out: string;
		try {
			const p = new URL(String(u), location.href);
			p.hash = p.username = p.password = "";
			p.searchParams.forEach((_, k) => {
				p.searchParams.set(k, "…");
			});
			out = decodeURI(p.href);
		} catch {
			out = String(u)
				.replace(/#.*$/, "")
				.replace(/=[^&]*/g, "=…");
		}
		return text(out, 512);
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

	/* Never throws into the page; parts joined like console output. */
	function addConsole(level: string, parts: ArrayLike<unknown>): void {
		try {
			push(store.console, { level, message: text(Array.from(parts, describe).join(" "), 500) });
		} catch {}
	}

	function addNetwork(method: unknown, target: unknown, status: number): void {
		try {
			const raw = String(target);
			if (ownUrl && raw.indexOf(ownUrl) === 0) return;
			push(store.network, {
				method: String(method || "GET")
					.toUpperCase()
					.slice(0, 16),
				url: url(raw),
				status,
			});
		} catch {}
	}

	if (collect.console) {
		let busy = false;
		for (const level of ["error", "warn"] as const) {
			const original = console[level];
			if (typeof original !== "function") continue;
			console[level] = function (this: Console, ...args: unknown[]) {
				if (!busy) {
					busy = true;
					addConsole(level, args);
					busy = false;
				}
				return original.apply(this, args);
			};
		}
		w.addEventListener("error", (e) => {
			if (e.target && e.target !== w) return;
			const where = e.filename ? ` (${url(e.filename)}:${e.lineno})` : "";
			addConsole("error", [(e.message || "Script error") + where]);
		});
		w.addEventListener("unhandledrejection", (e) => {
			addConsole("error", ["Unhandled rejection:", e.reason]);
		});
	}

	if (collect.network) {
		if (typeof w.fetch === "function") {
			const nativeFetch = w.fetch;
			w.fetch = function (this: unknown, ...args: Parameters<typeof fetch>) {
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
			};
		}
		if (w.XMLHttpRequest) {
			const proto: Xhr = w.XMLHttpRequest.prototype;
			const nativeOpen = proto.open;
			const nativeSend = proto.send;
			proto.open = function (this: Xhr, ...args: unknown[]) {
				this.__fixthisplz = { method: args[0], url: args[1] };
				return Reflect.apply(nativeOpen, this, args);
			};
			proto.send = function (this: Xhr, ...args: Parameters<XMLHttpRequest["send"]>) {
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
			};
		}
	}

	function createButton(): void {
		const b = cfg?.button || {};
		const i18n = cfg?.i18n || {};
		const loading = i18n.loading;
		const errorLoad = i18n.errorLoad;
		const el = document.createElement("button");
		el.id = "fixthisplz-button";
		el.type = "button";
		el.setAttribute("aria-label", b.label || "");
		el.setAttribute("data-fixthisplz-ui", "");
		if (b.tooltip) el.title = b.tooltip;

		if (b.iconType === "svg" && b.svgUrl) {
			const img = document.createElement("img");
			img.alt = "";
			img.src = b.svgUrl;
			el.appendChild(img);
		} else if (b.dashicon) {
			const icon = document.createElement("span");
			icon.className = `dashicons ${b.dashicon}`;
			icon.setAttribute("aria-hidden", "true");
			el.appendChild(icon);
		}
		if (b.shape === "pill") {
			const label = document.createElement("span");
			label.className = "fixthisplz-label";
			label.textContent = b.label || "";
			el.appendChild(label);
		}

		let warned = false;
		el.addEventListener("click", () => {
			el.disabled = true;
			el.setAttribute("aria-busy", "true");
			if (loading) el.title = String(loading);
			import("./reporter.js")
				.then((m) => m.open(cfg))
				.catch(() => {
					if (!warned) {
						warned = true;
						console.warn(`[fixthisplz] ${errorLoad || "Reporter module failed to load."}`);
					}
				})
				.then(() => {
					el.disabled = false;
					el.removeAttribute("aria-busy");
					el.title = b.tooltip || "";
				});
		});
		document.body.appendChild(el);
	}

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", createButton);
	} else {
		createButton();
	}
}

start();
