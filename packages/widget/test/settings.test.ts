import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { readMasking, SETTINGS_TIMEOUT_MS } from "../src/lib/settings.js";
import { type FixThisPlzOptions, resolveOptions } from "../src/options.js";

const settingsUrl = "https://hub.test/api/v1/projects/k/widget-settings";
const config = (options: Partial<FixThisPlzOptions> = {}) =>
	resolveOptions(
		{ onSubmit: async () => ({ number: "" }), settingsUrl, masking: { keys: ["local"] }, ...options },
		"https://site.test/",
	);
const local = { enabled: true, keys: ["local"] };
const answer = (body: unknown, status = 200) =>
	vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

test("the hub's setting wins when it answers, read without credentials and flagged as the widget's own request", async () => {
	const fetch = answer({ masking: { enabled: false, keys: [] } });
	vi.stubGlobal("fetch", fetch);
	assert.deepEqual(await readMasking(config()), { enabled: false, keys: [] });
	const [url, init] = fetch.mock.calls[0] ?? [];
	assert.equal(url, settingsUrl);
	assert.equal(init?.credentials, "omit");
	assert.equal((init as { fixThisPlzInternal?: boolean }).fixThisPlzInternal, true, "the loader does not log it");
	assert.ok(init?.signal instanceof AbortSignal);
});

test("without settingsUrl, the local rule applies and nothing is fetched", async () => {
	const fetch = answer({});
	vi.stubGlobal("fetch", fetch);
	assert.deepEqual(await readMasking(config({ settingsUrl: undefined })), local);
	assert.equal(fetch.mock.calls.length, 0);
});

test("a refusal, an invalid body or a network failure falls back to the local rule", async () => {
	for (const fetch of [
		answer({ code: "fixthisplz_disabled", message: "" }, 404),
		answer({ masking: { enabled: "no", keys: [] } }),
		vi.fn(async () => new Response("not json")),
		vi.fn(async () => {
			throw new TypeError("Failed to fetch");
		}),
	]) {
		vi.stubGlobal("fetch", fetch);
		assert.deepEqual(await readMasking(config()), local);
	}
});

test("a hub slower than the timeout falls back to the local rule", async () => {
	vi.useFakeTimers();
	try {
		vi.stubGlobal(
			"fetch",
			vi.fn(
				(_url: string, init: RequestInit) =>
					new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
			),
		);
		const read = readMasking(config());
		await vi.advanceTimersByTimeAsync(SETTINGS_TIMEOUT_MS);
		assert.deepEqual(await read, local);
		assert.equal(SETTINGS_TIMEOUT_MS, 3000);
	} finally {
		vi.useRealTimers();
	}
});

test("browsers without AbortSignal.timeout (Chrome before 103) still read the hub's setting", async () => {
	vi.stubGlobal(
		"AbortSignal",
		Object.assign(function AbortSignal() {}, { timeout: undefined }),
	);
	vi.stubGlobal("fetch", answer({ masking: { enabled: false, keys: [] } }));
	assert.deepEqual(await readMasking(config()), { enabled: false, keys: [] });
});
