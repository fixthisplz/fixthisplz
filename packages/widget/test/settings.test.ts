import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { readSettings, SETTINGS_TIMEOUT_MS } from "../src/lib/settings.js";

const settingsUrl = "https://hub.test/api/v1/projects/k/widget-settings";
const answer = (body: unknown, status = 200) =>
	vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

test("the hub's answer is read without credentials, flagged as the widget's own request, and parsed", async () => {
	const fetch = answer({ masking: { enabled: false, keys: [] }, appearance: { icon: "rocket", radius: 0 } });
	vi.stubGlobal("fetch", fetch);
	assert.deepEqual(await readSettings(settingsUrl), {
		masking: { enabled: false, keys: [] },
		appearance: { radius: 0 },
	});
	const [url, init] = fetch.mock.calls[0] ?? [];
	assert.equal(url, settingsUrl);
	assert.equal(init?.credentials, "omit");
	assert.equal((init as { fixThisPlzInternal?: boolean }).fixThisPlzInternal, true, "the loader does not log it");
	assert.ok(init?.signal instanceof AbortSignal);
});

test("a refusal, an invalid body or a network failure gives no settings: the init() options apply", async () => {
	for (const fetch of [
		answer({ code: "fixthisplz_disabled", message: "" }, 404),
		answer({ masking: { enabled: "no", keys: [] } }),
		vi.fn(async () => new Response("not json")),
		vi.fn(async () => {
			throw new TypeError("Failed to fetch");
		}),
	]) {
		vi.stubGlobal("fetch", fetch);
		assert.deepEqual(await readSettings(settingsUrl), {});
	}
});

test("a hub slower than the timeout gives no settings", async () => {
	vi.useFakeTimers();
	try {
		vi.stubGlobal(
			"fetch",
			vi.fn(
				(_url: string, init: RequestInit) =>
					new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
			),
		);
		const read = readSettings(settingsUrl);
		await vi.advanceTimersByTimeAsync(SETTINGS_TIMEOUT_MS);
		assert.deepEqual(await read, {});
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
	assert.deepEqual(await readSettings(settingsUrl), { masking: { enabled: false, keys: [] } });
});
