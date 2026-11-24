import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { afterEach, test, vi } from "vitest";
import { redactText } from "../src/lib/redact.js";
import { fake } from "./fake-dom.js";

const SOURCE = readFileSync(new URL("../src/loader.ts", import.meta.url), "utf8");
const DIAGNOSTICS = Symbol.for("fixthisplz.diagnostics");

interface Diagnostics {
	console: Array<{ message: string }>;
	network: Array<{ url: string }>;
}

/**
 * Runs the loader afresh on a fake page: these globals, with window being the global object itself (the plugin ran
 * its classic script in a new vm context; here the module is imported again over stubbed globals).
 */
async function runLoader(page: Record<string, unknown>): Promise<Diagnostics> {
	restorePage();
	for (const [name, value] of Object.entries(page)) vi.stubGlobal(name, value);
	vi.stubGlobal("window", globalThis);
	vi.resetModules();
	await import("../src/loader.js");
	return fake<Record<symbol, Diagnostics>>(globalThis)[DIAGNOSTICS] as Diagnostics;
}

/** Puts the real globals back and forgets what a previous run of the loader left. */
function restorePage(): void {
	vi.unstubAllGlobals();
	Reflect.deleteProperty(globalThis, DIAGNOSTICS);
	Reflect.deleteProperty(globalThis, "__fixThisPlzLoader");
}

afterEach(restorePage);

/** Runs the loader against a fake page whose fetch rejects with `error`; returns the logged network entries. */
async function failedRequests(calls: Array<[string, Record<string, unknown>]>) {
	const store = await runLoader({
		location: { href: "http://site.test/page/" },
		document: { readyState: "loading", addEventListener() {} },
		fixThisPlzConfig: { collect: { network: true }, restUrl: "http://site.test/wp-json/fixthisplz/v1/" },
		fetch: (_input: unknown, init?: { failWith?: string }) =>
			Promise.reject(Object.assign(new Error("x"), { name: init?.failWith ?? "TypeError" })),
	});
	// The page calls the fetch the loader installed, with its own init fields.
	const pageFetch = fake<(url: string, init: Record<string, unknown>) => Promise<unknown>>(globalThis.fetch);
	for (const [url, init] of calls) {
		await pageFetch(url, init).catch(() => {});
	}
	await new Promise((resolve) => setImmediate(resolve));
	return Array.from(store.network, (entry) => entry.url);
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

/** Runs the loader with console capture on, logs each message through console.error, returns the stored messages. */
async function loggedMessages(messages: string[]) {
	const pageConsole = { error(..._parts: unknown[]) {}, warn(..._parts: unknown[]) {} };
	const store = await runLoader({
		console: pageConsole,
		addEventListener() {},
		document: { readyState: "loading", addEventListener() {} },
		fixThisPlzConfig: { collect: { console: true } },
	});
	for (const message of messages) {
		pageConsole.error(message);
	}
	return Array.from(store.console, (entry) => entry.message);
}

test("loader redacts console messages exactly like lib/redact.js", async () => {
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
		await loggedMessages(samples),
		samples.map((s) => redactText(s, 500)),
	);
	assert.deepEqual(await loggedMessages(["jérôme.dupont@example.test"]), ["[email]"]);
});

test("loader stays within its size budget", () => {
	// The plugin measured its plain JavaScript loader.js. Here: loader.ts without its types, whitespace collapsed
	// (the formatter lays it out differently). Step 6 replaces this with budgets on the built chunks (spec 6.6).
	assert.ok(Buffer.byteLength(stripTypeScriptTypes(SOURCE).replace(/\s+/g, " ")) <= 6144);
});
