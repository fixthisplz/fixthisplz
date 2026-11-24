import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { gzipSync } from "node:zlib";
import { afterEach, test, vi } from "vitest";
import { redactText } from "../src/lib/redact.js";
import { collectDiagnostics, type Loader } from "../src/loader.js";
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

test("loader redacts console messages exactly like lib/redact.js", () => {
	const samples = [
		"failed for jean.dupont@example.test",
		"failed for jérôme.dupont@example.test",
		"émilie@example.test",
		"contact@société.test",
		"jean+bugs@example.test",
		"/api/users/jean%40example.test",
		`Bearer abc.def eyJa.b.c ${"a".repeat(40)}`,
	];
	assert.deepEqual(
		loggedMessages(samples),
		samples.map((s) => redactText(s, 500)),
	);
	assert.deepEqual(loggedMessages(["jérôme.dupont@example.test"]), ["[email]"]);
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

test("entry modules stay within the 10 kB gzip budget of the entry chunk", () => {
	// The plugin measured its plain JavaScript loader.js against 6 kB. The entry is now init(), the buffers, the host,
	// the button, its stylesheet and its icon: spec 6.6 gives the entry chunk 10 kB gzipped. Here, its sources without
	// types, whitespace collapsed; step 6 replaces this with budgets on the built chunks.
	const files = ["index.ts", "fixthisplz.ts", "options.ts", "loader.ts", "lib/i18n.ts", "lib/styles.ts"];
	const read = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
	const code = [...files.map((f) => stripTypeScriptTypes(read(f))), read("styles/host.css")]
		.join("\n")
		.replace(/\s+/g, " ");
	const icon = readFileSync(new URL("../../../brand/svg/icons/icon-widget-currentcolor.svg", import.meta.url));
	assert.ok(gzipSync(Buffer.concat([Buffer.from(code), icon])).byteLength <= 10240);
});
