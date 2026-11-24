/* Anti-bot widget (spec 6.3). The provider script is injected once, only when the dialog opens.
 * mountCaptcha never throws: a provider that cannot load makes getToken() reject with CaptchaUnavailableError. */

import type { CaptchaOptions, CaptchaProvider } from "../options.js";
import { withTimeout } from "./async.js";

const LOAD_TIMEOUT_MS = 15000;
const ACTION = "bug_report";
const scripts = new Map<string, Promise<void>>();

export class CaptchaUnavailableError extends Error {
	constructor() {
		super("Anti-bot provider unavailable.");
		this.name = "CaptchaUnavailableError";
	}
}

/** The mounted widget. */
export interface Captcha {
	getToken(): Promise<string>;
	reset(): void;
	destroy(): void;
}

/** What the provider APIs below return for a rendered widget. */
interface RenderedWidget {
	token(): Promise<string>;
	reset(): void;
	remove(): void;
}

/** The parts of the turnstile, hcaptcha and grecaptcha globals used here. */
interface ProviderApi {
	render(container: HTMLElement, options: Record<string, string>): unknown;
	getResponse(id: unknown): string | undefined;
	reset(id: unknown): void;
	remove(id: unknown): void;
}
interface RecaptchaApi extends ProviderApi {
	ready(callback: () => void): void;
	execute(siteKey: string, options: { action: string }): PromiseLike<string> | string;
}
interface ProviderGlobals {
	turnstile?: ProviderApi;
	hcaptcha?: ProviderApi;
	grecaptcha?: RecaptchaApi;
}
// The provider scripts define their API as a global of the page.
const providerGlobals = (): ProviderGlobals => window as ProviderGlobals;

function loadScript(url: string): Promise<void> {
	let promise = scripts.get(url);
	if (!promise) {
		promise = new Promise<void>((resolve, reject) => {
			const script = document.createElement("script");
			script.src = url;
			script.async = true;
			script.setAttribute("data-fixthisplz-ui", "");
			script.onload = () => resolve();
			script.onerror = () => reject(new CaptchaUnavailableError());
			document.head.appendChild(script);
		}).catch((error: unknown) => {
			scripts.delete(url); // a later dialog may retry
			throw error;
		});
		scripts.set(url, promise);
	}
	return promise;
}

/** Resolves with get() once it returns something truthy; rejects after the timeout. */
function waitFor<T>(get: () => T | false | null | undefined, timeout = LOAD_TIMEOUT_MS): Promise<T> {
	return new Promise((resolve, reject) => {
		const started = Date.now();
		const tick = (): void => {
			let value: T | false | null | undefined;
			try {
				value = get();
			} catch {
				value = undefined;
			}
			if (value) {
				resolve(value);
			} else if (Date.now() - started > timeout) {
				reject(new CaptchaUnavailableError());
			} else {
				setTimeout(tick, 50);
			}
		};
		tick();
	});
}

const unavailable = (): Error => new CaptchaUnavailableError();

const grecaptchaReady = (): Promise<RecaptchaApi> =>
	waitFor(() => {
		const g = providerGlobals().grecaptcha;
		return g && typeof g.ready === "function" && g;
	}).then((g) =>
		withTimeout(new Promise<RecaptchaApi>((resolve) => g.ready(() => resolve(g))), LOAD_TIMEOUT_MS, unavailable),
	);

const PROVIDERS: Readonly<
	Record<
		CaptchaProvider,
		{ script(siteKey: string): string; render(container: HTMLElement, siteKey: string): Promise<RenderedWidget> }
	>
> = {
	turnstile: {
		script: () => "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
		async render(container, siteKey) {
			const api = await waitFor(() => {
				const turnstile = providerGlobals().turnstile;
				return turnstile && typeof turnstile.render === "function" && turnstile;
			});
			const id = api.render(container, { sitekey: siteKey, action: ACTION, theme: "auto" });
			return {
				token: async () => api.getResponse(id) || "",
				reset: () => api.reset(id),
				remove: () => api.remove(id),
			};
		},
	},
	hcaptcha: {
		script: () => "https://js.hcaptcha.com/1/api.js?render=explicit",
		async render(container, siteKey) {
			const api = await waitFor(() => {
				const hcaptcha = providerGlobals().hcaptcha;
				return hcaptcha && typeof hcaptcha.render === "function" && hcaptcha;
			});
			const id = api.render(container, { sitekey: siteKey });
			return {
				token: async () => api.getResponse(id) || "",
				reset: () => api.reset(id),
				remove: () => api.remove(id),
			};
		},
	},
	recaptcha_v2: {
		script: () => "https://www.google.com/recaptcha/api.js?render=explicit",
		async render(container, siteKey) {
			const api = await grecaptchaReady();
			const id = api.render(container, { sitekey: siteKey });
			return {
				token: async () => api.getResponse(id) || "",
				reset: () => api.reset(id),
				remove: () => {},
			};
		},
	},
	recaptcha_v3: {
		script: (siteKey) => `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`,
		async render(_container, siteKey) {
			const api = await grecaptchaReady();
			return {
				token: () =>
					withTimeout(Promise.resolve(api.execute(siteKey, { action: ACTION })), LOAD_TIMEOUT_MS, unavailable),
				reset: () => {},
				remove: () => {},
			};
		},
	},
};

/** Mounts the provider widget in container; the script is the provider's official one unless scriptUrl is set. */
export async function mountCaptcha(container: HTMLElement, options: CaptchaOptions): Promise<Captcha> {
	const provider = PROVIDERS[options.provider];
	let widget: RenderedWidget | null = null;
	let failure: CaptchaUnavailableError | null = null;
	try {
		await withTimeout(loadScript(options.scriptUrl || provider.script(options.siteKey)), LOAD_TIMEOUT_MS, unavailable);
		widget = await provider.render(container, options.siteKey);
	} catch {
		failure = new CaptchaUnavailableError();
	}

	return {
		async getToken() {
			if (failure || !widget) {
				throw failure || new CaptchaUnavailableError();
			}
			try {
				return String((await widget.token()) || "");
			} catch {
				throw new CaptchaUnavailableError();
			}
		},
		reset() {
			try {
				widget?.reset();
			} catch {
				/* widget already gone */
			}
		},
		destroy() {
			try {
				widget?.remove();
			} catch {
				/* widget already gone */
			}
		},
	};
}
