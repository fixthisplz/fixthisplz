// @vitest-environment happy-dom
// A real DOM (happy-dom): init() builds a custom element with a shadow root, which hand-made fakes cannot stand for.
import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { FixThisPlz } from "../src/index.js";

const onSubmit = async () => ({ number: "#1" });
const quiet = { collect: { console: false, network: false } };

const hosts = () => Array.from(document.querySelectorAll("fixthisplz-widget"));
const buttonOf = (host: Element | undefined) =>
	host?.shadowRoot?.getElementById("fixthisplz-button") as HTMLButtonElement | null | undefined;

afterEach(() => {
	FixThisPlz.destroy();
	document.documentElement.lang = "";
	vi.unstubAllGlobals();
});

test("init() adds the button with the translated label and the default inline icon", () => {
	document.documentElement.lang = "fr-FR";
	FixThisPlz.init({ onSubmit, ...quiet });
	const [host] = hosts();
	const button = buttonOf(host);
	assert.equal(hosts().length, 1);
	assert.equal(button?.getAttribute("aria-label"), "Signaler un bug");
	assert.equal(button?.title, "Signaler un bug");
	assert.equal(button?.getAttribute("data-position"), "bottom-right");
	assert.ok(host?.hasAttribute("data-fixthisplz-ui"), "the host is marked as widget UI");
	assert.match(button?.querySelector("slot")?.innerHTML ?? "", /^<svg[^>]*>.*fill="currentColor"/s);
});

test("button options set the label, position and an image icon; button: false adds no button", () => {
	FixThisPlz.init({ onSubmit, ...quiet, button: { label: "Feedback", position: "top-left", icon: "/icon.png" } });
	const button = buttonOf(hosts()[0]);
	assert.equal(button?.getAttribute("aria-label"), "Feedback");
	assert.equal(button?.getAttribute("data-position"), "top-left");
	const icon = button?.querySelector("slot img");
	assert.deepEqual([icon?.getAttribute("src"), icon?.getAttribute("alt")], ["/icon.png", ""]);
	assert.equal(button?.querySelector("svg"), null);
	FixThisPlz.destroy();
	FixThisPlz.init({ onSubmit, ...quiet, button: false });
	assert.equal(hosts().length, 1, "the host is still there: the picker and the dialog open in it");
	assert.equal(buttonOf(hosts()[0]), null);
});

test("init() refuses wrong options with a TypeError and leaves nothing behind", () => {
	// @ts-expect-error: both modes at once, as a plain-JavaScript host could pass them.
	assert.throws(() => FixThisPlz.init({ onSubmit, endpoint: "/api" }), TypeError);
	assert.equal(hosts().length, 0);
	FixThisPlz.init({ onSubmit, ...quiet }); // the failed call did not count as started
});

test("a second init() without destroy() throws; after destroy() it works again", () => {
	FixThisPlz.init({ onSubmit, ...quiet });
	assert.throws(() => FixThisPlz.init({ onSubmit, ...quiet }), { name: "TypeError", message: /already started/ });
	assert.equal(hosts().length, 1);
	FixThisPlz.destroy();
	assert.equal(hosts().length, 0, "destroy() removes the host and its button");
	FixThisPlz.destroy(); // nothing to do
	FixThisPlz.init({ endpoint: "/api/reports", ...quiet });
	assert.equal(hosts().length, 1);
});

test("destroy() restores console and fetch patched by init()", () => {
	const pageFetch = async () => new Response();
	const pageConsole = { error() {}, warn() {} };
	const before = [pageConsole.error, pageConsole.warn];
	vi.stubGlobal("fetch", pageFetch);
	vi.stubGlobal("console", pageConsole);
	FixThisPlz.init({ onSubmit });
	assert.notEqual(globalThis.fetch, pageFetch);
	assert.notEqual(pageConsole.error, before[0]);
	FixThisPlz.destroy();
	assert.equal(globalThis.fetch, pageFetch);
	assert.deepEqual([pageConsole.error, pageConsole.warn], before);
});

test("open() before init() throws", () => {
	assert.throws(() => FixThisPlz.open(), /call FixThisPlz.init\(\) first/);
});

test("button.icon takes a built-in name: its SVG is built by the widget, the button waits for it", async () => {
	FixThisPlz.init({ onSubmit, ...quiet, button: { icon: "megaphone" } });
	const button = buttonOf(hosts()[0]);
	assert.equal(button?.hidden, true, "no empty button while the icon loads");
	await vi.waitFor(() => assert.equal(button?.hidden, false));
	const svg = button?.querySelector("slot svg");
	assert.equal(svg?.getAttribute("viewBox"), "0 0 24 24");
	assert.equal(svg?.getAttribute("stroke"), "currentColor", "it follows --ftp-button-fg");
	FixThisPlz.destroy();
	FixThisPlz.init({ onSubmit, ...quiet, button: { icon: "fixthisplz" } });
	assert.match(buttonOf(hosts()[0])?.querySelector("slot")?.innerHTML ?? "", /fill="currentColor"/, "the default one");
});

test("theme: 'light' or 'dark' is set on the host, where the dialog's CSS reads it; unset or 'auto' follows the system", () => {
	FixThisPlz.init({ onSubmit, ...quiet, theme: "dark" });
	assert.equal(hosts()[0]?.getAttribute("data-theme"), "dark");
	FixThisPlz.destroy();
	FixThisPlz.init({ onSubmit, ...quiet });
	assert.equal(hosts()[0]?.hasAttribute("data-theme"), false);
});
