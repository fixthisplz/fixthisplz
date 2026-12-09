import assert from "node:assert/strict";
import { BUTTON_POSITIONS, DEFAULT_MASKED_PARAMS, DIALOG_THEMES, limits } from "@fixthisplz/schema";
import { test } from "vitest";
import { resolveOptions } from "../src/options.js";

const onSubmit = async () => ({ number: "#1" });
const endpoint = "https://example.test/api/reports";

/** resolveOptions() with options the types would refuse: what a plain-JavaScript host may pass. */
const resolve = (options: unknown) => resolveOptions(options, "https://example.test/app/page");

function rejects(options: unknown, message: RegExp): void {
	assert.throws(
		() => resolve(options),
		(error: unknown) => error instanceof TypeError && message.test(error.message),
	);
}

test("init options need exactly one of endpoint or onSubmit", () => {
	rejects(undefined, /options are required/);
	rejects({}, /exactly one of `endpoint` or `onSubmit`/);
	rejects({ endpoint, onSubmit }, /exactly one of `endpoint` or `onSubmit`/);
	rejects({ endpoint: " " }, /`endpoint` must be a non-empty string/);
	rejects({ endpoint: 42 }, /`endpoint` must be a non-empty string/);
	rejects({ onSubmit: "https://x.test" }, /`onSubmit` must be a function/);
});

test("headers and credentials only go with endpoint, with the right types", () => {
	rejects({ onSubmit, headers: { "X-A": "1" } }, /`headers` and `credentials` only apply with `endpoint`/);
	rejects({ onSubmit, credentials: "include" }, /only apply with `endpoint`/);
	rejects({ endpoint, headers: { "X-A": 1 } }, /`headers` must be an object of strings/);
	rejects({ endpoint, headers: { "content-type": "text/plain" } }, /`headers` must not set Content-Type/);
	rejects({ endpoint, headers: { "Content-Type": "multipart/form-data" } }, /boundary/);
	rejects({ endpoint, credentials: "always" }, /`credentials` must be one of 'omit', 'same-origin', 'include'/);
});

test("endpoint mode defaults to same-origin credentials and no extra header", () => {
	assert.deepEqual(resolve({ endpoint }).submit, { endpoint, headers: {}, credentials: "same-origin" });
	const headers = { "X-WP-Nonce": "abc" };
	assert.deepEqual(resolve({ endpoint, headers, credentials: "include" }).submit, {
		endpoint,
		headers,
		credentials: "include",
	});
	assert.deepEqual(resolve({ onSubmit }).submit, { onSubmit });
});

test("the endpoint is resolved once, at init(), against the page's base URL", () => {
	const submit = (url: string) => resolve({ endpoint: url }).submit as { endpoint: string };
	assert.equal(submit("api/reports").endpoint, "https://example.test/app/api/reports");
	assert.equal(submit("/api/reports?v=1").endpoint, "https://example.test/api/reports?v=1");
	assert.equal(submit(endpoint).endpoint, endpoint);
	rejects({ endpoint: "http://[::1" }, /`endpoint` must be a valid URL/);
});

test("unknown and wrongly typed options are refused by name", () => {
	rejects({ onSubmit, restUrl: "/wp-json/" }, /unknown option `options.restUrl`/);
	rejects({ onSubmit, button: { shape: "pill" } }, /unknown option `button.shape`/);
	rejects({ onSubmit, button: { position: "center" } }, /`button.position` must be one of 'bottom-right'/);
	rejects({ onSubmit, button: true }, /`button` must be an object/);
	rejects({ onSubmit, dialog: { askEmail: "yes" } }, /`dialog.askEmail` must be a boolean/);
	rejects({ onSubmit, dialog: { exportFormats: ["pdf"] } }, /`dialog.exportFormats` must be an array/);
	rejects({ onSubmit, dialog: { captureMethod: "screen" } }, /`dialog.captureMethod` must be one of 'tab', 'dom'/);
	rejects({ onSubmit, collect: { console: 1 } }, /`collect.console` must be a boolean/);
	rejects({ onSubmit, sensitiveSelectors: ".secret" }, /`sensitiveSelectors` must be an array of strings/);
	rejects({ onSubmit, locale: 12 }, /`locale` must be a string/);
	rejects({ onSubmit, messages: { submit: 1 } }, /`messages` must be an object of strings/);
});

test("captcha needs a known provider and a site key", () => {
	rejects({ onSubmit, captcha: { provider: "turnstile" } }, /needs a `provider` and a `siteKey`/);
	rejects({ onSubmit, captcha: { provider: "none", siteKey: "k" } }, /`captcha.provider` must be one of/);
	assert.deepEqual(resolve({ onSubmit, captcha: { provider: "hcaptcha", siteKey: "k" } }).captcha, {
		provider: "hcaptcha",
		siteKey: "k",
		scriptUrl: undefined,
	});
});

test("metadata is a flat map of at most 20 keys of 1 to 64 characters", () => {
	rejects({ onSubmit, metadata: { version: 2 } }, /`metadata` must be an object of strings/);
	rejects({ onSubmit, metadata: ["a"] }, /`metadata` must be an object of strings/);
	const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, "v"]));
	rejects({ onSubmit, metadata: many }, /more than 20 keys/);
	rejects({ onSubmit, metadata: { "": "v" } }, /keys must have 1 to 64 characters/);
	rejects({ onSubmit, metadata: { ["é".repeat(65)]: "v" } }, /keys must have 1 to 64 characters/);
	const metadata = { ["é".repeat(64)]: "v", app_version: "2.3.1" };
	const resolved = resolve({ onSubmit, metadata }).metadata;
	assert.deepEqual(resolved, metadata);
	assert.notEqual(resolved, metadata, "copied: a later change by the host does not leak in");
});

test("defaults mirror the plugin's", () => {
	const config = resolve({ onSubmit });
	assert.deepEqual(config.dialog, {
		title: undefined,
		instructions: undefined,
		privacyText: undefined,
		privacyUrl: undefined,
		askEmail: false,
		screenshot: true,
		captureMethod: "tab",
		maskCapture: false,
		exportFormats: ["md", "json", "txt"],
	});
	assert.deepEqual(config.collect, { console: true, network: true });
	assert.deepEqual(config.button, { position: undefined, label: undefined, icon: undefined });
	assert.equal(resolve({ onSubmit, button: false }).button, false);
	assert.deepEqual(config.sensitiveSelectors, []);
	assert.equal(config.captcha, undefined);
	assert.equal(config.metadata, undefined);
	assert.deepEqual(config.masking, { enabled: true, keys: DEFAULT_MASKED_PARAMS });
	assert.equal(config.settingsUrl, undefined);
	assert.equal(config.theme, undefined, "unset: the hub may fill it in; the widget then follows the system");
});

test("theme is 'auto', 'light' or 'dark'; button positions come from the schema's list", () => {
	for (const theme of DIALOG_THEMES) assert.equal(resolve({ onSubmit, theme }).theme, theme);
	rejects({ onSubmit, theme: "sepia" }, /`theme` must be one of 'auto', 'light', 'dark'/);
	for (const position of BUTTON_POSITIONS) {
		assert.equal((resolve({ onSubmit, button: { position } }).button || null)?.position, position);
	}
});

test("masking is false or an object of parameter names, normalized and checked", () => {
	assert.deepEqual(resolve({ onSubmit, masking: false }).masking, { enabled: false, keys: [] });
	assert.deepEqual(resolve({ onSubmit, masking: {} }).masking, { enabled: true, keys: DEFAULT_MASKED_PARAMS });
	assert.deepEqual(resolve({ onSubmit, masking: { keys: [" Order ", "token", "order"] } }).masking, {
		enabled: true,
		keys: ["order", "token"],
	});
	assert.deepEqual(resolve({ onSubmit, masking: { keys: [] } }).masking, { enabled: true, keys: [] });
	rejects({ onSubmit, masking: true }, /`masking` must be an object/);
	rejects({ onSubmit, masking: { words: [] } }, /unknown option `masking.words`/);
	rejects({ onSubmit, masking: { keys: "token" } }, /`masking.keys` must be an array of parameter names/);
	rejects({ onSubmit, masking: { keys: ["a b"] } }, /`masking.keys` must be an array of parameter names/);
	const many = Array.from({ length: limits.maskedParams + 1 }, (_, i) => `k${i}`);
	rejects({ onSubmit, masking: { keys: many } }, /`masking.keys` has more than 50 names/);
});

test("settingsUrl is resolved once against the page's base URL, like endpoint", () => {
	const settingsUrl = (url: string) => resolve({ endpoint, settingsUrl: url }).settingsUrl;
	assert.equal(
		settingsUrl("/api/v1/projects/k/widget-settings"),
		"https://example.test/api/v1/projects/k/widget-settings",
	);
	assert.equal(resolve({ onSubmit, settingsUrl: "settings" }).settingsUrl, "https://example.test/app/settings");
	rejects({ endpoint, settingsUrl: 1 }, /`settingsUrl` must be a valid URL/);
	rejects({ endpoint, settingsUrl: "http://[::1" }, /`settingsUrl` must be a valid URL/);
});
