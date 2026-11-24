// @vitest-environment happy-dom
// The captcha loader (spec 6.7): the provider script, each provider's API, and failures that never throw at mount.
// The scripts never really load: appendChild is replaced and fires load or error itself.
import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { CaptchaUnavailableError, mountCaptcha } from "../src/lib/captcha.js";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

/** Replaces script loading: records each script and fires `outcome` on it. */
function scripts(outcome: "load" | "error" = "load") {
	const added: HTMLScriptElement[] = [];
	vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
		const script = node as HTMLScriptElement;
		added.push(script);
		queueMicrotask(() => (outcome === "load" ? script.onload : script.onerror)?.call(script, new Event(outcome)));
		return node;
	});
	return added;
}

const widgetApi = (token: string) => ({
	render: vi.fn(() => "id-1"),
	getResponse: vi.fn(() => token),
	reset: vi.fn(),
	remove: vi.fn(),
});

// Loads are cached per script URL: each test uses its own site key (in reCAPTCHA v3's URL) or scriptUrl.
let n = 0;
const unique = () => {
	n += 1;
	return n;
};
const siteKey = () => `key-${unique()}`;
const scriptUrl = () => `https://captcha.test/${unique()}.js`;

test("turnstile: loads its official script once per URL, renders explicitly and reads the token", async () => {
	const added = scripts();
	const api = widgetApi("tok");
	vi.stubGlobal("turnstile", api);
	const container = document.createElement("div");
	const options = { provider: "turnstile" as const, siteKey: "k" };
	const captcha = await mountCaptcha(container, options);
	await mountCaptcha(container, options);
	assert.equal(added.length, 1, "one script for both mounts");
	assert.equal(added[0]?.src, "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
	assert.ok(added[0]?.hasAttribute("data-fixthisplz-ui"));
	assert.deepEqual(api.render.mock.calls[0], [
		container,
		{ sitekey: options.siteKey, action: "bug_report", theme: "auto" },
	]);
	assert.equal(await captcha.getToken(), "tok");
	captcha.reset();
	captcha.destroy();
	assert.deepEqual([api.reset.mock.calls[0], api.remove.mock.calls[0]], [["id-1"], ["id-1"]]);
});

test("hcaptcha and reCAPTCHA v2 render a widget; scriptUrl replaces the official script", async () => {
	const added = scripts();
	const hcaptcha = widgetApi("h");
	const grecaptcha = { ...widgetApi("g"), ready: (callback: () => void) => callback(), execute: vi.fn() };
	vi.stubGlobal("hcaptcha", hcaptcha);
	vi.stubGlobal("grecaptcha", grecaptcha);
	const h = await mountCaptcha(document.createElement("div"), {
		provider: "hcaptcha",
		siteKey: "k",
		scriptUrl: "https://proxy.test/hcaptcha.js",
	});
	const g = await mountCaptcha(document.createElement("div"), { provider: "recaptcha_v2", siteKey: "k2" });
	assert.equal(added[0]?.src, "https://proxy.test/hcaptcha.js");
	assert.equal(added[1]?.src, "https://www.google.com/recaptcha/api.js?render=explicit");
	assert.deepEqual([await h.getToken(), await g.getToken()], ["h", "g"]);
});

test("reCAPTCHA v3 renders nothing and asks for a token on submit, with the site key in the script URL", async () => {
	const added = scripts();
	const key = siteKey();
	const grecaptcha = {
		...widgetApi(""),
		ready: (callback: () => void) => callback(),
		execute: vi.fn(async () => "v3"),
	};
	vi.stubGlobal("grecaptcha", grecaptcha);
	const captcha = await mountCaptcha(document.createElement("div"), { provider: "recaptcha_v3", siteKey: key });
	assert.equal(added[0]?.src, `https://www.google.com/recaptcha/api.js?render=${key}`);
	assert.equal(grecaptcha.render.mock.calls.length, 0);
	assert.equal(await captcha.getToken(), "v3");
	assert.deepEqual(grecaptcha.execute.mock.calls[0], [key, { action: "bug_report" }]);
});

test("a script that fails to load: mount resolves, getToken rejects, and the next mount tries again", async () => {
	let added = scripts("error");
	const options = { provider: "turnstile" as const, siteKey: "k", scriptUrl: scriptUrl() };
	const failed = await mountCaptcha(document.createElement("div"), options);
	await assert.rejects(failed.getToken(), CaptchaUnavailableError);
	failed.reset(); // nothing rendered: no-ops
	failed.destroy();

	vi.restoreAllMocks();
	added = scripts();
	vi.stubGlobal("turnstile", widgetApi("tok"));
	const retried = await mountCaptcha(document.createElement("div"), options);
	assert.equal(added.length, 1, "the failed load was not cached");
	assert.equal(await retried.getToken(), "tok");
});

test("a provider whose API never appears is unavailable after the timeout", async () => {
	vi.useFakeTimers();
	scripts();
	const mounting = mountCaptcha(document.createElement("div"), {
		provider: "hcaptcha",
		siteKey: "k",
		scriptUrl: scriptUrl(),
	});
	await vi.advanceTimersByTimeAsync(16_000);
	await assert.rejects((await mounting).getToken(), CaptchaUnavailableError);
});

test("a provider that throws while reading the token is reported as unavailable", async () => {
	scripts();
	const api = widgetApi("");
	api.getResponse.mockImplementation(() => {
		throw new Error("gone");
	});
	vi.stubGlobal("turnstile", api);
	const captcha = await mountCaptcha(document.createElement("div"), {
		provider: "turnstile",
		siteKey: "k",
		scriptUrl: scriptUrl(),
	});
	await assert.rejects(captcha.getToken(), CaptchaUnavailableError);
});
