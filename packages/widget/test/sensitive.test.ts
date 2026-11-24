import assert from "node:assert/strict";
import { test } from "vitest";
import { closestAny, isEditable, matchesAny, sensitiveList } from "../src/lib/sensitive.js";
import { fake } from "./fake-dom.js";

interface Node {
	parent: Node | null;
	getAttribute(name: string): string | null;
	matches(selector: string): boolean;
	closest(selector: string): Node | null;
}

/* Minimal fake element: matches/closest understand "[attr]" and ".class"; anything else is an invalid selector. */
function el(attrs: Record<string, unknown> = {}, parent: Node | null = null): Node {
	const test = (node: Node, selector: string): boolean => {
		const attr = /^\[([\w-]+)\]$/.exec(selector);
		if (attr) return node.getAttribute(attr[1] as string) !== null;
		if (selector.startsWith(".")) return (node.getAttribute("class") || "").split(/\s+/).includes(selector.slice(1));
		throw new SyntaxError(`invalid selector ${selector}`);
	};
	const node: Node = {
		parent,
		getAttribute: (name) => (Object.hasOwn(attrs, name) ? String(attrs[name]) : null),
		matches: (selector) => test(node, selector),
		closest(selector) {
			for (let n: Node | null = node; n; n = n.parent) {
				if (test(n, selector)) return n;
			}
			return null;
		},
	};
	return node;
}

test("sensitiveList always holds the built-in marker and drops blanks and non-strings", () => {
	assert.deepEqual(sensitiveList(), ["[data-ftp-mask]"]);
	assert.deepEqual(sensitiveList(".x"), ["[data-ftp-mask]"]);
	assert.deepEqual(sensitiveList([".a", "", "  ", 3, null, ".b"]), ["[data-ftp-mask]", ".a", ".b"]);
});

test('isEditable is true for any contenteditable value except "false"', () => {
	assert.equal(isEditable(el({ contenteditable: "" })), true);
	assert.equal(isEditable(el({ contenteditable: "plaintext-only" })), true);
	assert.equal(isEditable(el({ contenteditable: "FALSE" })), false);
	assert.equal(isEditable(el()), false);
});

test("matchesAny tests the node itself, closestAny its ancestors too; invalid selectors are ignored", () => {
	const parent = el({ "data-ftp-mask": "" });
	const child = el({ class: "card" }, parent);
	const selectors = sensitiveList(["div >>> bad", ".card"]);
	assert.equal(matchesAny(fake(child), selectors), true);
	assert.equal(matchesAny(fake(child), sensitiveList(["div >>> bad"])), false);
	assert.equal(closestAny(fake(child), sensitiveList(["div >>> bad"])), true);
	assert.equal(closestAny(fake(el({}, el())), selectors), false);
});
