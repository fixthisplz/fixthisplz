import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { collectDiagnostics, cut, type Loader, RAW_MAX } from "../src/loader.js";
import { type FixThisPlzOptions, resolveOptions } from "../src/options.js";
import { fake } from "./fake-dom.js";

const onSubmit = async () => ({ number: "" });
let running: Loader | null = null;

/** A page before DOMContentLoaded: the button is never added, only the buffers run. */
const loadingDocument = () => ({
	readyState: "loading",
	documentElement: { lang: "en" },
	addEventListener() {},
	removeEventListener() {},
});

const BASE = "http://site.test/app/page";

/**
 * Starts the buffers on a fake page: these globals, with window being the global object itself (the plugin ran its
 * classic script in a new vm context; here they run over stubbed globals). Returns what they collect.
 */
function runLoader(page: Record<string, unknown>, options: Partial<FixThisPlzOptions> = {}) {
	for (const [name, value] of Object.entries(page)) vi.stubGlobal(name, value);
	vi.stubGlobal("window", globalThis);
	const { diagnostics, restore } = collectDiagnostics(resolveOptions({ onSubmit, ...options }, BASE));
	running = { open() {}, stop: restore };
	return diagnostics;
}

afterEach(() => {
	running?.stop();
	running = null;
	vi.unstubAllGlobals();
});

/** Runs the loader against a fake page whose fetch rejects with `error`; returns the logged network entries. */
async function failedRequests(
	calls: Array<[string, Record<string, unknown>]>,
	options: Partial<FixThisPlzOptions> = {},
) {
	const location = { href: "http://site.test/page/" };
	const diagnostics = runLoader(
		{
			location,
			document: loadingDocument(),
			fetch: (_input: unknown, init?: { failWith?: string }) =>
				Promise.reject(Object.assign(new Error("x"), { name: init?.failWith ?? "TypeError" })),
		},
		{ collect: { console: false, network: true }, ...options },
	);
	// The page calls the fetch the loader installed, with its own init fields.
	const pageFetch = fake<(url: string, init: Record<string, unknown>) => Promise<unknown>>(globalThis.fetch);
	for (const [url, init] of calls) {
		if (url === "pushState") {
			location.href = String(init.to); // the page navigated without reloading
			continue;
		}
		await pageFetch(url, init).catch(() => {});
	}
	await new Promise((resolve) => setImmediate(resolve));
	return Array.from(diagnostics.network, (entry) => entry.url);
}

test("loader logs a page fetch that fails", async () => {
	assert.deepEqual(await failedRequests([["http://cdn.test/a.css", {}]]), ["http://cdn.test/a.css"]);
});

test("loader does not log a fetch made by the capture itself", async () => {
	assert.deepEqual(await failedRequests([["http://cdn.test/a.css", { fixThisPlzInternal: true }]]), []);
});

test("loader does not log aborted or timed-out fetches", async () => {
	const calls: Array<[string, Record<string, unknown>]> = [
		["http://cdn.test/abort", { failWith: "AbortError" }],
		["http://cdn.test/timeout", { failWith: "TimeoutError" }],
	];
	assert.deepEqual(await failedRequests(calls), []);
});

test("loader does not log requests to the endpoint, relative or absolute, whatever their query", async () => {
	const calls: Array<[string, Record<string, unknown>]> = [
		["/api/reports", {}],
		["http://site.test/api/reports?x=1", {}],
		["http://site.test/api/reports-old", {}],
		["http://other.test/api/reports", {}],
	];
	assert.deepEqual(await failedRequests(calls, { onSubmit: undefined, endpoint: "/api/reports" }), [
		"http://site.test/api/reports-old",
		"http://other.test/api/reports",
	]);
});

test("the endpoint skip uses the URL resolved at init(), even after the page changed its address", async () => {
	const calls: Array<[string, Record<string, unknown>]> = [
		["pushState", { to: "http://site.test/other/deep/" }],
		["http://site.test/app/api/reports", {}],
		["api/reports", {}],
	];
	assert.deepEqual(await failedRequests(calls, { onSubmit: undefined, endpoint: "api/reports" }), [
		"http://site.test/other/deep/api/reports",
	]);
});

/** Runs the loader with console capture on, logs each message through console.error, returns the stored messages. */
function loggedMessages(messages: string[]) {
	const pageConsole = { error(..._parts: unknown[]) {}, warn(..._parts: unknown[]) {} };
	const diagnostics = runLoader(
		{ console: pageConsole, addEventListener() {}, removeEventListener() {}, document: loadingDocument() },
		{ collect: { console: true, network: false } },
	);
	for (const message of messages) {
		pageConsole.error(message);
	}
	running?.stop();
	running = null;
	vi.unstubAllGlobals();
	return Array.from(diagnostics.console, (entry) => entry.message);
}

test("the buffers keep console messages and request URLs raw: masking happens when the report is built", async () => {
	const message = "failed for jean@example.test, Bearer abc";
	assert.deepEqual(loggedMessages([message]), [message]);
	assert.deepEqual(await failedRequests([["/api/x?token=abc&mode=hub#top", {}]]), [
		"http://site.test/api/x?token=abc&mode=hub#top",
	]);
});

test("cut() bounds a raw value and drops the trailing piece it would split", () => {
	assert.equal(cut("short"), "short");
	const token = "t".repeat(RAW_MAX);
	assert.equal(cut(`see ${token}`), "see ");
	assert.equal(cut(`https://h.test/?a=1&token=${token}`), "https://h.test/?a=1&token=");
	assert.equal(Array.from(cut("é".repeat(RAW_MAX + 10))).length, 0, "one word too long is dropped whole");
	const words = "ab ".repeat(RAW_MAX);
	assert.ok(Array.from(cut(words)).length <= RAW_MAX);
	assert.ok(cut(words).endsWith(" "));
});

test("long console messages are stored cut", () => {
	const [stored = ""] = loggedMessages([`x ${"secret".repeat(RAW_MAX)}`]);
	assert.equal(stored, "x ");
});

test("restore() puts back console, fetch and XMLHttpRequest and removes its window listeners", () => {
	const pageConsole = { error() {}, warn() {} };
	const pageFetch = async () => new Response();
	class PageXhr {
		open() {}
		send() {}
	}
	const originals = () => [
		pageConsole.error,
		pageConsole.warn,
		globalThis.fetch,
		PageXhr.prototype.open,
		PageXhr.prototype.send,
	];
	const before = originals();
	const listeners = new Set<unknown>();
	runLoader({
		console: pageConsole,
		fetch: pageFetch,
		XMLHttpRequest: PageXhr,
		addEventListener: (_type: string, fn: unknown) => listeners.add(fn),
		removeEventListener: (_type: string, fn: unknown) => listeners.delete(fn),
		document: loadingDocument(),
	});
	const patched = originals();
	assert.ok(
		patched.every((fn, i) => fn !== before[i]),
		"every function is patched",
	);
	assert.equal(listeners.size, 2, "error and unhandledrejection");

	running?.stop();
	running = null;
	assert.deepEqual(
		originals(),
		before.map((fn, i) => (i === 2 ? pageFetch : fn)),
	);
	assert.equal(listeners.size, 0);
});

test("restore() leaves a patch made over its own in place", () => {
	const pageConsole = { error() {}, warn() {} };
	runLoader({ console: pageConsole, addEventListener() {}, removeEventListener() {}, document: loadingDocument() });
	const later = () => {};
	pageConsole.error = later; // another script wrapped console.error after init()
	running?.stop();
	running = null;
	assert.equal(pageConsole.error, later);
});
