import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { focusables, isProviderFocus, trapFocus, wrapTarget } from "../src/lib/focus-trap.js";
import { fake } from "./fake-dom.js";

const [a, b, c] = ["a", "b", "c"].map((name) => ({ name }));
const outside = { name: "outside" };

test("wrapTarget wraps Tab from the last element and Shift+Tab from the first", () => {
	assert.equal(wrapTarget([a, b, c], c, true, false), a);
	assert.equal(wrapTarget([a, b, c], a, true, true), c);
});

test("wrapTarget lets the browser move focus between inner elements", () => {
	assert.equal(wrapTarget([a, b, c], a, true, false), null);
	assert.equal(wrapTarget([a, b, c], b, true, true), null);
	assert.equal(wrapTarget([a, b, c], c, true, true), null);
});

test("wrapTarget brings focus back inside when it is elsewhere", () => {
	assert.equal(wrapTarget([a, b, c], outside, false, false), a);
	assert.equal(wrapTarget([a, b, c], outside, false, true), c);
	assert.equal(wrapTarget([a], a, true, false), a, "a single element keeps the focus");
});

test("focusables keeps only rendered elements outside a [hidden] part, in document order", () => {
	const node = (name: string, { rects = 1, hidden = false } = {}) => ({
		name,
		getClientRects: () => ({ length: rects }),
		closest: (s: string) => (s === "[hidden]" && hidden ? {} : null),
	});
	const shown = node("shown");
	const list = [shown, node("display-none", { rects: 0 }), node("in-hidden", { hidden: true }), node("last")];
	let asked = "";
	const panel = {
		querySelectorAll: (selector: string) => {
			asked = selector;
			return list;
		},
	};
	assert.deepEqual(
		focusables(fake(panel)).map((n) => fake<{ name: string }>(n).name),
		["shown", "last"],
	);
	for (const part of [
		"a[href]",
		"button:not([disabled])",
		"textarea:not([disabled])",
		"summary",
		"iframe",
		'[tabindex]:not([tabindex="-1"])',
	]) {
		assert.ok(asked.includes(part), part);
	}
});

test("isProviderFocus lets focus go to iframes and to an anti-bot popup near its frame", () => {
	interface FakeNode {
		nodeType: number;
		tagName: string;
		parentElement?: FakeNode;
		querySelector: (s: string) => object | null;
	}
	const body: FakeNode = { nodeType: 1, tagName: "BODY", querySelector: () => ({}) };
	const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.assign(globalThis, { document: { body } });
	const el = (parentElement: FakeNode, hasFrame = false): FakeNode => ({
		nodeType: 1,
		tagName: "DIV",
		parentElement,
		querySelector: (s) => (hasFrame && /recaptcha/.test(s) ? {} : null),
	});
	try {
		assert.equal(isProviderFocus(fake({ nodeType: 1, tagName: "IFRAME" })), true);
		const popup = el(body, true);
		assert.equal(isProviderFocus(fake(el(el(popup)))), true, "two levels below the popup that holds the frame");
		assert.equal(isProviderFocus(fake(el(el(el(popup))))), false, "deeper than three levels");
		assert.equal(isProviderFocus(fake(el(body))), false, "the page itself, never the body (which holds every frame)");
		assert.equal(isProviderFocus(null), false);
		assert.equal(isProviderFocus(fake({ nodeType: 3 })), false);
	} finally {
		if (saved) Object.defineProperty(globalThis, "document", saved);
		else Reflect.deleteProperty(globalThis, "document");
	}
});

test("trapFocus reads the real focus target inside the shadow root, not the host it is retargeted to", () => {
	// A browser hands document listeners the host as event.target; the composed path starts at the real element.
	const listeners: Record<string, (event: object) => void> = {};
	vi.stubGlobal("document", {
		addEventListener: (type: string, fn: (event: object) => void) => {
			listeners[type] = fn;
		},
		removeEventListener() {},
	});
	const host = {
		name: "host",
		nodeType: 1,
		tagName: "FIXTHISPLZ-WIDGET",
		parentElement: null,
		querySelector: () => null,
	};
	const inside = { name: "description" };
	const outside = { name: "page link", nodeType: 1, tagName: "A", parentElement: null, querySelector: () => null };
	let refocused = 0;
	const first = { getClientRects: () => ({ length: 1 }), closest: () => null, focus: () => (refocused += 1) };
	const root = { contains: (n: unknown) => n === inside, addEventListener() {}, removeEventListener() {} };
	const panel = { querySelectorAll: () => [first] };
	try {
		const stop = trapFocus({ root: fake(root), panel: fake(panel), isActive: () => true, onEscape() {} });
		listeners.focusin?.({ target: host, composedPath: () => [inside, host] });
		assert.equal(refocused, 0, "focus moving inside the dialog stays where it is");
		listeners.focusin?.({ target: outside, composedPath: () => [outside] });
		assert.equal(refocused, 1, "focus that left the dialog is brought back");
		stop();
	} finally {
		vi.unstubAllGlobals();
	}
});
