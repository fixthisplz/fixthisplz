import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { FixThisPlz } from "../src/index.js";

interface FakeNode {
	tag: string;
	attributes: Record<string, string>;
	children: FakeNode[];
	innerHTML: string;
	[property: string]: unknown;
}

/** A page whose DOM is ready: just what init() and destroy() touch (no jsdom). */
function fakePage(lang = "en") {
	const body: FakeNode[] = [];
	const createElement = (tag: string): FakeNode => {
		const node: FakeNode = {
			tag,
			attributes: {},
			children: [],
			innerHTML: "",
			setAttribute(name: string, value: string) {
				node.attributes[name] = value;
			},
			removeAttribute(name: string) {
				delete node.attributes[name];
			},
			addEventListener() {},
			appendChild(child: FakeNode) {
				node.children.push(child);
			},
			querySelector: () => null,
			remove() {
				body.splice(body.indexOf(node), 1);
			},
		};
		return node;
	};
	vi.stubGlobal("document", {
		readyState: "complete",
		baseURI: "https://site.test/",
		documentElement: { lang },
		body: { appendChild: (node: FakeNode) => body.push(node) },
		createElement,
		addEventListener() {},
		removeEventListener() {},
	});
	vi.stubGlobal("window", globalThis);
	vi.stubGlobal("location", { href: "https://site.test/" });
	return body;
}

const onSubmit = async () => ({ number: "#1" });
const quiet = { collect: { console: false, network: false } };

afterEach(() => {
	FixThisPlz.destroy();
	vi.unstubAllGlobals();
});

test("init() adds the button with the translated label and the default inline icon", () => {
	const body = fakePage("fr-FR");
	FixThisPlz.init({ onSubmit, ...quiet });
	const [button] = body;
	assert.equal(body.length, 1);
	assert.equal(button?.id, "fixthisplz-button");
	assert.equal(button?.attributes["aria-label"], "Signaler un bug");
	assert.equal(button?.title, "Signaler un bug");
	assert.equal(button?.attributes["data-position"], "bottom-right");
	assert.ok("data-fixthisplz-ui" in (button?.attributes ?? {}));
	assert.match(button?.innerHTML ?? "", /^<svg[^>]*>.*fill="currentColor"/s);
});

test("button options set the label, position and an image icon; button: false adds nothing", () => {
	const body = fakePage();
	FixThisPlz.init({ onSubmit, ...quiet, button: { label: "Feedback", position: "top-left", icon: "/icon.png" } });
	const [button] = body;
	assert.equal(button?.attributes["aria-label"], "Feedback");
	assert.equal(button?.attributes["data-position"], "top-left");
	assert.equal(button?.innerHTML, "");
	assert.deepEqual(
		button?.children.map((img) => [img.tag, img.src, img.alt]),
		[["img", "/icon.png", ""]],
	);
	FixThisPlz.destroy();
	FixThisPlz.init({ onSubmit, ...quiet, button: false });
	assert.equal(body.length, 0);
});

test("init() refuses wrong options with a TypeError and leaves nothing behind", () => {
	const body = fakePage();
	// @ts-expect-error: both modes at once, as a plain-JavaScript host could pass them.
	assert.throws(() => FixThisPlz.init({ onSubmit, endpoint: "/api" }), TypeError);
	assert.equal(body.length, 0);
	FixThisPlz.init({ onSubmit, ...quiet }); // the failed call did not count as started
});

test("a second init() without destroy() throws; after destroy() it works again", () => {
	const body = fakePage();
	FixThisPlz.init({ onSubmit, ...quiet });
	assert.throws(() => FixThisPlz.init({ onSubmit, ...quiet }), { name: "TypeError", message: /already started/ });
	assert.equal(body.length, 1);
	FixThisPlz.destroy();
	assert.equal(body.length, 0, "destroy() removes the button");
	FixThisPlz.destroy(); // nothing to do
	FixThisPlz.init({ endpoint: "/api/reports", ...quiet });
	assert.equal(body.length, 1);
});

test("destroy() restores console and fetch patched by init()", () => {
	fakePage();
	const pageFetch = async () => new Response();
	const pageConsole = { error() {}, warn() {} };
	const before = [pageConsole.error, pageConsole.warn];
	vi.stubGlobal("fetch", pageFetch);
	vi.stubGlobal("console", pageConsole);
	vi.stubGlobal("addEventListener", () => {});
	vi.stubGlobal("removeEventListener", () => {});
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
