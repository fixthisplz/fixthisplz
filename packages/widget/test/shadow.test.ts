// @vitest-environment happy-dom
// Shadow DOM (spec 6.2) needs a real DOM: shadow roots, slots, custom elements, adopted stylesheets, composed paths,
// computed custom properties. happy-dom provides them; the rest of the suite keeps its hand-made fakes.
import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { type CallbackOptions, FixThisPlz } from "../src/index.js";
import { buildDialog } from "../src/lib/dialog-view.js";
import { translator } from "../src/lib/i18n.js";
import { cancelInspect, inspect } from "../src/lib/inspector.js";
import { catalogs } from "../src/lib/messages.js";
import { adoptStyles } from "../src/lib/styles.js";
import { resolveOptions } from "../src/options.js";
import hostCss from "../src/styles/host.css";
import reporterCss from "../src/styles/reporter.css";

const onSubmit = async () => ({ number: "#1" });
const quiet = { collect: { console: false, network: false } };
const t = translator(catalogs, "en", {});

function start(options: Pick<CallbackOptions, "button"> = {}) {
	FixThisPlz.init({ onSubmit, ...quiet, ...options });
	const host = document.querySelector("fixthisplz-widget") as HTMLElement;
	const ui = host.shadowRoot as ShadowRoot;
	const button = ui.getElementById("fixthisplz-button") as HTMLButtonElement;
	return { host, ui, button };
}

const css = (ui: ShadowRoot) => ui.adoptedStyleSheets.flatMap((sheet) => Array.from(sheet.cssRules, (r) => r.cssText));
const tab = (target: Element, shiftKey = false) =>
	target.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, composed: true }));

afterEach(() => {
	FixThisPlz.destroy();
	document.body.replaceChildren();
	vi.unstubAllGlobals();
});

test("init() renders into a <fixthisplz-widget> with an open shadow root; destroy() removes it", () => {
	const { host, ui, button } = start();
	assert.equal(ui.mode, "open");
	assert.equal(host.parentNode, document.body);
	assert.equal(
		customElements.get("fixthisplz-widget"),
		undefined,
		"no global definition that destroy() could not undo",
	);
	assert.equal(document.getElementById("fixthisplz-button"), null, "nothing of the UI in the page's DOM");
	assert.equal(button.getRootNode(), ui);
	FixThisPlz.destroy();
	assert.equal(document.querySelector("fixthisplz-widget"), null);
	const again = start(); // a second init() gets a new host
	assert.notEqual(again.host, host);
});

test("the styles live in the shadow root: the page loads no stylesheet", () => {
	const { ui } = start();
	assert.equal(document.querySelectorAll("style, link").length, 0);
	assert.equal(ui.adoptedStyleSheets.length, 1, "the entry adds the button's sheet only");
	assert.ok(css(ui).some((rule) => rule.startsWith("#fixthisplz-button")));
	assert.ok(css(ui).some((rule) => rule.startsWith(":host")));
});

test("theming: brand defaults, overridden by custom properties on the host", () => {
	const { host, button } = start();
	const style = () => getComputedStyle(button);
	assert.equal(style().backgroundColor.toUpperCase(), "#6825D5", "the brand accent");
	assert.equal(style().color, "#fff");
	assert.equal(style().width, "52px");
	host.style.setProperty("--ftp-accent", "#0a7d33");
	assert.equal(style().backgroundColor, "#0a7d33", "the button follows the accent");
	host.style.setProperty("--ftp-button-bg", "#222");
	host.style.setProperty("--ftp-button-fg", "#ff0");
	host.style.setProperty("--ftp-button-size", "64px");
	host.style.setProperty("--ftp-z-index", "42");
	assert.deepEqual(
		[style().backgroundColor, style().color, style().width, style().zIndex],
		["#222", "#ff0", "64px", "42"],
	);
});

test("the button and the dialog are exposed as parts", () => {
	const { button } = start();
	assert.equal(button.getAttribute("part"), "button");
	const { dialog } = resolveOptions({ onSubmit }, "https://site.test/");
	const view = buildDialog({ t, dlg: dialog });
	assert.equal(view.panel.getAttribute("part"), "dialog");
	assert.equal(view.panel.getAttribute("role"), "dialog");
});

test("icon: SVG markup inline, an image URL, or the page's own element in the icon slot", () => {
	let { host, button } = start({ button: { icon: '<svg viewBox="0 0 1 1"><title>Bug</title><path d="M0 0"/></svg>' } });
	const slot = button.querySelector("slot") as HTMLSlotElement;
	assert.equal(slot.name, "icon");
	const svg = slot.querySelector("svg");
	assert.equal(svg?.getAttribute("aria-hidden"), "true");
	assert.equal(svg?.querySelector("title"), null, "the button has its own name");
	const own = document.createElement("span");
	own.slot = "icon";
	own.className = "dashicons dashicons-flag";
	host.append(own);
	assert.deepEqual(slot.assignedElements(), [own], "a page element in the slot replaces the icon");
	FixThisPlz.destroy();
	({ button } = start({ button: { icon: "https://cdn.test/bug.png" } }));
	assert.equal(button.querySelector("slot img")?.getAttribute("src"), "https://cdn.test/bug.png");
});

test("the reporter opens the picker in the shadow root and, when it ends, gives the focus back to the button", async () => {
	const { ui, button } = start();
	button.click();
	await vi.waitFor(() => assert.ok(ui.getElementById("fixthisplz-inspector")));
	assert.equal(ui.adoptedStyleSheets.length, 2, "the reporter brought its sheet");
	const bar = ui.querySelector(".fixthisplz-inspect-bar") as HTMLElement;
	assert.equal(ui.activeElement, bar);
	bar.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
	assert.equal(ui.getElementById("fixthisplz-inspector"), null);
	// document.getElementById cannot reach the button any more: the reporter looks it up in the shadow root.
	await vi.waitFor(() => assert.ok(ui.activeElement === button, "the button has the focus"));
});

/** A picker in a widget-like host, on a page with one paragraph and one link. */
function picker() {
	const page = document.createElement("p");
	page.textContent = "Typo here";
	const link = document.createElement("a");
	link.href = "#next";
	link.textContent = "next";
	const host = document.createElement("fixthisplz-widget");
	host.setAttribute("data-fixthisplz-ui", "");
	document.body.append(page, link, host);
	const ui = host.attachShadow({ mode: "open" });
	const result = inspect({ t, ui });
	const buttons = Array.from(ui.querySelectorAll("button"));
	return { page, link, ui, result, buttons };
}

test("theme on the host forces the dialog's palette; without it the palette follows prefers-color-scheme", () => {
	const { ui } = picker();
	adoptStyles(ui, reporterCss);
	const host = ui.host as HTMLElement;
	const bar = ui.querySelector(".fixthisplz-inspect-bar") as HTMLElement;
	const background = () => getComputedStyle(bar).backgroundColor;
	assert.equal(background(), "#fff", "the system is light here");
	host.setAttribute("data-theme", "dark");
	assert.equal(background(), "#1b1530");
	host.setAttribute("data-theme", "light");
	assert.equal(background(), "#fff");
	host.style.setProperty("--ftp-bg", "#eee");
	assert.equal(background(), "#eee", "a property the page sets still wins");
	cancelInspect();
});

test("the picker lives in the shadow root and recognises its own events by their composed path", async () => {
	const { page, ui, result, buttons } = picker();
	assert.equal(document.querySelector(".fixthisplz-inspect-bar"), null);
	assert.ok(ui.querySelector(".fixthisplz-inspect-bar"));
	page.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", bubbles: true, composed: true }));
	const [select] = buttons;
	assert.equal(select?.disabled, false, "a page element was highlighted");
	select?.click(); // from inside the shadow root: neither blocked nor picked
	assert.equal(await result, page);
});

test("the picker's Tab order follows the focus inside the shadow root", async () => {
	const { link, ui, result, buttons } = picker();
	const [, wholePage, cancel] = buttons;
	const bar = ui.querySelector(".fixthisplz-inspect-bar") as HTMLElement;
	tab(bar);
	assert.equal(ui.activeElement, wholePage);
	tab(wholePage as Element); // document.activeElement is the host here: the shadow root's activeElement is read
	assert.equal(ui.activeElement, cancel);
	tab(cancel as Element);
	assert.equal(document.activeElement, link, "then the page's focusable elements");
	tab(link, true);
	assert.equal(ui.activeElement, cancel, "and back into the bar");
	cancel?.click();
	assert.equal(await result, null);
});

test("the dialog's focus trap lets Tab move inside the shadow root and wraps at the ends", () => {
	const { ui } = start();
	const { dialog } = resolveOptions({ onSubmit }, "https://site.test/");
	const view = buildDialog({ t, dlg: dialog });
	ui.append(view.root);
	return import("../src/lib/focus-trap.js").then(({ focusables, trapFocus }) => {
		const stop = trapFocus({ root: view.root, panel: view.panel, isActive: () => true, onEscape() {} });
		const list = focusables(view.panel);
		const [first, second] = list;
		const last = list.at(-1) as HTMLElement;
		second?.focus();
		const backwards = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
		second?.dispatchEvent(backwards);
		assert.equal(backwards.defaultPrevented, false, "between inner elements the browser moves the focus");
		last.focus();
		tab(last);
		assert.equal(ui.activeElement, first, "Tab on the last element wraps to the first");
		stop();
	});
});

/** A page fetch, so that the tests can see whether init() left it patched. */
function pageFetch() {
	const original = async () => new Response();
	vi.stubGlobal("fetch", original);
	return original;
}

test("init() refuses a browser without constructable stylesheets before patching anything", () => {
	const original = pageFetch();
	vi.stubGlobal("CSSStyleSheet", undefined);
	assert.throws(() => FixThisPlz.init({ onSubmit }), {
		name: "Error",
		message: /constructable stylesheets.*Safari 16\.4/,
	});
	assert.equal(globalThis.fetch, original, "fetch is not patched");
	assert.equal(document.querySelector("fixthisplz-widget"), null);
	vi.unstubAllGlobals();
	FixThisPlz.init({ onSubmit, ...quiet }); // the failed call did not count as started
});

test("a mount that throws restores console, fetch and XHR; init() rethrows and may run again", () => {
	const original = pageFetch();
	const attach = vi.spyOn(Element.prototype, "attachShadow").mockImplementation(() => {
		throw new Error("no shadow");
	});
	assert.throws(() => FixThisPlz.init({ onSubmit }), /no shadow/);
	assert.equal(globalThis.fetch, original, "fetch is restored");
	attach.mockRestore();
	FixThisPlz.init({ onSubmit, ...quiet });
	assert.ok(document.querySelector("fixthisplz-widget"));
});

test("a mount deferred to DOMContentLoaded that throws restores the patches and logs one error", () => {
	const original = pageFetch();
	const errors: unknown[][] = [];
	vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
		errors.push(args);
	});
	const state = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
	FixThisPlz.init({ onSubmit, collect: { console: false, network: true } });
	assert.notEqual(globalThis.fetch, original, "patched while the page loads");
	state.mockRestore();
	const attach = vi.spyOn(Element.prototype, "attachShadow").mockImplementation(() => {
		throw new Error("no shadow");
	});
	document.dispatchEvent(new Event("DOMContentLoaded"));
	attach.mockRestore();
	assert.equal(globalThis.fetch, original, "fetch is restored");
	assert.equal(errors.length, 1);
	assert.match(String(errors[0]?.[0]), /\[fixthisplz\]/);
	vi.restoreAllMocks();
});

test("a slotted svg or img gets the size of the built-in icon", () => {
	assert.match(
		hostCss,
		/::slotted\(svg\),\s*::slotted\(img\)\s*\{[^}]*width: calc\(var\(--fixthisplz-button-size\) \* 0\.46\)/,
	);
});

test("the host takes no room in the page: display contents after the reset", () => {
	const { host } = start();
	document.body.style.display = "flex";
	assert.equal(getComputedStyle(host).display, "contents");
	document.body.style.display = "";
});

test("the picker picks the element inside a page component's open shadow root, not its host", async () => {
	const component = document.createElement("x-card");
	const inner = document.createElement("span");
	component.attachShadow({ mode: "open" }).append(inner);
	const { result } = picker();
	document.body.prepend(component);
	// A browser retargets event.target to the component; the composed path starts at the real element.
	const event = new MouseEvent("click", { bubbles: true, composed: true, cancelable: true });
	Object.defineProperty(event, "composedPath", {
		value: () => [inner, inner.parentNode, component, document.body, document.documentElement, document, window],
	});
	component.dispatchEvent(event);
	assert.ok((await result) === inner, "the inner element is picked");
});
