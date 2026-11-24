import assert from "node:assert/strict";
import { test, vi } from "vitest";

test("importing the package in Node touches neither window nor document", async () => {
	assert.equal(typeof window, "undefined");
	assert.equal(typeof document, "undefined");
	vi.resetModules();
	const widget = await import("../src/index.js");
	assert.deepEqual(Object.keys(widget), ["FixThisPlz"]);
	assert.deepEqual(Object.keys(widget.FixThisPlz).sort(), ["destroy", "init", "open"]);
	assert.equal(typeof window, "undefined");
});
