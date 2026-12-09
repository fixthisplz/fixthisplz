// @vitest-environment happy-dom
// The hub's settings at page load (spec 2026-12-09 §3 to §5): one fetch, precedence of the page's options, display
// modes, the review link and the reveal memory. A real DOM: the button, the address and storage are involved.
import assert from "node:assert/strict";
import { DEFAULT_APPEARANCE, type WidgetSettings } from "@fixthisplz/schema";
import { afterEach, beforeEach, test, vi } from "vitest";
import { appearanceCss, withHub } from "../src/hub-settings.js";
import { type CallbackOptions, FixThisPlz } from "../src/index.js";
import { resolveOptions } from "../src/options.js";

const onSubmit = async () => ({ number: "#1" });
const quiet = { collect: { console: false, network: false } };
const settingsUrl = "https://hub.test/api/v1/projects/pk_1/widget-settings";
const REVEAL_KEY = "fixthisplz:reveal:pk_1";
const DAY_MS = 86_400_000;

const setUrl = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
const host = () => document.querySelector("fixthisplz-widget");
const button = () => host()?.shadowRoot?.getElementById("fixthisplz-button") ?? null;
const picker = () => host()?.shadowRoot?.querySelector(".fixthisplz-inspect-bar") ?? null;
const config = (options: Partial<CallbackOptions> = {}) =>
	resolveOptions({ onSubmit, settingsUrl, ...options }, "https://site.test/");

/** A fetch that answers the settings URL with body; counts the requests to it. */
function hubAnswers(body: unknown) {
	const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body)));
	vi.stubGlobal("fetch", fetch);
	return fetch;
}

/** A fetch that answers only when answer() is called; resolves once the widget has asked. */
function hubWaits() {
	let answer: (body: unknown) => void = () => {};
	const fetch = vi.fn(
		() => new Promise<Response>((resolve) => (answer = (body) => resolve(new Response(JSON.stringify(body))))),
	);
	vi.stubGlobal("fetch", fetch);
	return {
		asked: () => vi.waitFor(() => assert.equal(fetch.mock.calls.length, 1)),
		answer: (body: unknown) => answer(body),
	};
}

/** init() with the hub's settings; resolves once the widget has used the answer (its host is in the page). */
async function start(body: unknown, options: Partial<CallbackOptions> = {}) {
	const fetch = hubAnswers(body);
	FixThisPlz.init({ onSubmit, settingsUrl, ...quiet, ...options });
	await vi.waitFor(() => assert.ok(host(), "the widget started"));
	return fetch;
}

beforeEach(() => {
	setUrl("https://site.test/shop?order=42");
	localStorage.clear();
});

afterEach(() => {
	FixThisPlz.destroy();
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

test("an option the page passes to init() wins; the hub fills in only what the page left unset", () => {
	const page = config({ button: { label: "Feedback" }, theme: "light", masking: { keys: ["local"] } });
	const hub: Partial<WidgetSettings> = {
		masking: { enabled: false, keys: [] },
		appearance: { label: "From the hub", position: "top-left", icon: "bug", theme: "dark" },
	};
	const merged = withHub(page, hub);
	assert.deepEqual(merged.button, { label: "Feedback", position: "top-left", icon: "bug" });
	assert.equal(merged.theme, "light");
	assert.deepEqual(merged.masking, hub.masking, "masking: the hub's setting wins, as in 0.1.0");
	assert.equal(withHub(config({ button: false }), hub).button, false, "button: false stays");
	assert.deepEqual(withHub(page, {}), page, "nothing from the hub: the page's options as they are");
});

test("the hub's colours, size and radius become --ftp-* properties on the host, with readable text colours", () => {
	const properties = (css: string) =>
		Object.fromEntries(
			[...css.matchAll(/(--ftp-[a-z-]+):([^;}]+)/g)].map(([, name, value]) => [name as string, value as string]),
		);
	assert.equal(appearanceCss({}), "", "nothing sent: nothing set, the defaults of the CSS apply");
	assert.match(appearanceCss({ radius: 0 }), /^:host\{[^}]*\}$/);
	assert.deepEqual(
		properties(appearanceCss({ buttonSize: 60, buttonColor: "#FFE14D", accentColor: "#123456", radius: 0 })),
		{
			"--ftp-button-size": "60px",
			"--ftp-button-bg": "#FFE14D",
			"--ftp-button-fg": "#000",
			"--ftp-accent": "#123456",
			"--ftp-accent-fg": "#fff",
			"--ftp-radius": "0px",
		},
	);
	// The button follows the accent only in CSS: with a hub accent alone it keeps the hub's default button colour.
	assert.deepEqual(properties(appearanceCss({ accentColor: "#ffffff" })), {
		"--ftp-button-bg": DEFAULT_APPEARANCE.buttonColor,
		"--ftp-button-fg": "#fff",
		"--ftp-accent": "#ffffff",
		"--ftp-accent-fg": "#000",
	});
	// Mid grey: black gives 4.7:1, white 4.5:1.
	assert.equal(properties(appearanceCss({ buttonColor: "#777777" }))["--ftp-button-fg"], "#000");
});

test("the button waits for the hub's answer, then shows with the hub's appearance and theme", async () => {
	const hub = hubWaits();
	FixThisPlz.init({ onSubmit, settingsUrl, ...quiet });
	await hub.asked();
	assert.equal(button(), null, "no button that would show and then move or disappear");
	hub.answer({ appearance: { position: "top-left", label: "Tell us", theme: "dark", buttonColor: "#FFE14D" } });
	await vi.waitFor(() => assert.ok(button()));
	assert.equal(button()?.getAttribute("data-position"), "top-left");
	assert.equal(button()?.getAttribute("aria-label"), "Tell us");
	assert.equal(host()?.getAttribute("data-theme"), "dark");
	const rules = host()?.shadowRoot?.adoptedStyleSheets.flatMap((sheet) => Array.from(sheet.cssRules, (r) => r.cssText));
	assert.ok(
		rules?.some((rule) => /^:host\s*\{[^}]*--ftp-button-bg:\s*#FFE14D/i.test(rule)),
		String(rules),
	);
});

test("one fetch per page: the reporter reuses the answer instead of reading the settings again", async () => {
	const fetch = await start({ masking: { enabled: false, keys: [] } });
	FixThisPlz.open();
	await vi.waitFor(() => assert.ok(picker(), "the picker is open"));
	assert.deepEqual(
		fetch.mock.calls.map(([url]) => url),
		[settingsUrl],
	);
});

test("without settingsUrl, nothing is fetched and the button is there at once, as in 0.1.0", () => {
	const fetch = hubAnswers({});
	setUrl("https://site.test/shop?fixthisplz");
	FixThisPlz.init({ onSubmit, ...quiet });
	assert.ok(button());
	assert.equal(fetch.mock.calls.length, 0);
	assert.equal(location.href, "https://site.test/shop?fixthisplz", "no review link without the hub");
});

test("a hub that fails leaves the page's options: the button shows", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => {
			throw new TypeError("Failed to fetch");
		}),
	);
	FixThisPlz.init({ onSubmit, settingsUrl, ...quiet, button: { position: "top-right" } });
	await vi.waitFor(() => assert.ok(button()));
	assert.equal(button()?.getAttribute("data-position"), "top-right");
});

test("open() before the answer waits for it", async () => {
	const hub = hubWaits();
	FixThisPlz.init({ onSubmit, settingsUrl, ...quiet });
	FixThisPlz.open();
	await hub.asked();
	assert.equal(picker(), null);
	hub.answer({ display: { mode: "hidden" } });
	await vi.waitFor(() => assert.ok(picker()));
});

test("hidden: never a button, but open() still starts a report", async () => {
	await start({ display: { mode: "hidden" } });
	assert.equal(button(), null);
	FixThisPlz.open();
	await vi.waitFor(() => assert.ok(picker()));
});

test("the review link opens a report and leaves the address, by parameter or by fragment", async () => {
	setUrl("https://site.test/shop?a=1&fixthisplz=anything&b=%20x#top");
	await start({ display: { mode: "hidden" } });
	await vi.waitFor(() => assert.ok(picker()));
	assert.equal(location.href, "https://site.test/shop?a=1&b=%20x#top", "the other parameters are kept as they were");
	assert.equal(button(), null, "hidden stays hidden");
	FixThisPlz.destroy();

	setUrl("https://site.test/shop?a=1#review");
	await start({ display: { linkName: "review" } });
	await vi.waitFor(() => assert.ok(picker()));
	assert.equal(location.href, "https://site.test/shop?a=1");
});

test("the review link also works on hashchange, for single-page apps", async () => {
	await start({});
	assert.equal(picker(), null);
	history.replaceState(null, "", "#fixthisplz");
	window.dispatchEvent(new HashChangeEvent("hashchange"));
	await vi.waitFor(() => assert.ok(picker()));
	assert.equal(location.href, "https://site.test/shop?order=42");
	FixThisPlz.destroy();
	history.replaceState(null, "", "#fixthisplz");
	window.dispatchEvent(new HashChangeEvent("hashchange"));
	assert.equal(location.hash, "#fixthisplz", "destroy() stops watching the address");
});

test("other names are not the review link", async () => {
	setUrl("https://site.test/shop?fixthisplzz&x=fixthisplz#fixthisplz-2");
	await start({});
	assert.equal(picker(), null, "the link is checked as the widget starts");
	assert.equal(location.href, "https://site.test/shop?fixthisplzz&x=fixthisplz#fixthisplz-2");
});

test("reveal: hidden until the review link is opened in this browser, then shown for revealDays", async () => {
	const display = { mode: "reveal", revealDays: 7 };
	await start({ display });
	assert.equal(button(), null);
	FixThisPlz.destroy();

	setUrl("https://site.test/shop?fixthisplz");
	const before = Date.now();
	await start({ display });
	await vi.waitFor(() => assert.ok(picker()));
	assert.ok(button(), "the link reveals the button at once");
	const until = Number(localStorage.getItem(REVEAL_KEY));
	assert.ok(until >= before + 7 * DAY_MS && until <= Date.now() + 7 * DAY_MS, String(until));
	FixThisPlz.destroy();

	await start({ display });
	assert.ok(button(), "remembered on the next page");
	FixThisPlz.destroy();

	localStorage.setItem(REVEAL_KEY, String(Date.now() - 1));
	await start({ display });
	assert.equal(button(), null, "expired");
});

test("reveal without storage: the link still opens a report", async () => {
	vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
		throw new DOMException("denied", "SecurityError");
	});
	vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new DOMException("denied", "SecurityError");
	});
	setUrl("https://site.test/shop?fixthisplz");
	await start({ display: { mode: "reveal" } });
	await vi.waitFor(() => assert.ok(picker()));
});

test("an icon named by the hub is a built-in one; unknown names are ignored", async () => {
	await start({ appearance: { icon: "rocket" } });
	assert.match(button()?.querySelector("slot")?.innerHTML ?? "", /fill="currentColor"/, "the default icon");
	FixThisPlz.destroy();

	await start({ appearance: { icon: "flag" } });
	await vi.waitFor(() => assert.equal(button()?.hidden, false));
	const svg = button()?.querySelector("slot svg");
	assert.equal(svg?.getAttribute("viewBox"), "0 0 24 24");
	assert.equal(svg?.getAttribute("aria-hidden"), "true");
	assert.ok(svg?.querySelector("path"));
});
