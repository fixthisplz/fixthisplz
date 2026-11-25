import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
	DEFAULT_MASKED_PARAMS,
	DEFAULT_MASKING,
	isMaskedParam,
	limits,
	type MaskingSettings,
	maskContext,
	maskText,
	maskUrl,
	normalizeMaskedParam,
	parseWidgetSettings,
	type ReportContext,
} from "../src/index.js";

const on = DEFAULT_MASKING;
const off: MaskingSettings = { enabled: false, keys: [...DEFAULT_MASKED_PARAMS] };
const text = (s: unknown, max: number) => maskText(s, max, on);
const url = (s: unknown, max: number) => maskUrl(s, max, on);

// The rules of the widget's former lib/redact.ts, themselves ported 1:1 from the plugin's tests/php/test-redactor.php.
// Query values are no longer all masked: the URL cases below use names that match the default list.
describe("text and URL rules (ported from the plugin's Redactor.php)", () => {
	test("maskText masks email jwt bearer long tokens", () => {
		const out = text(`contact jean@ex.test Bearer abc.def eyJa.b.c ${"a".repeat(40)}`, 5000);
		assert.ok(!out.includes("jean@"), "email leaked");
		assert.ok(!out.includes("abc.def"), "bearer leaked");
		assert.ok(!out.includes("eyJa"), "jwt leaked");
		assert.ok(!out.includes("aaaa"), "long run leaked");
		assert.ok(out.includes("[email]") && out.includes("[token]"));
		assert.ok(out.includes("Bearer [token]"));
	});

	test("maskText keeps short alphanumeric runs", () => {
		assert.equal(text(`abc ${"b".repeat(31)}`, 5000), `abc ${"b".repeat(31)}`);
	});

	test("maskUrl drops fragment and credentials and masks a listed parameter", () => {
		assert.equal(url("https://u:p@site.test/p?token=abc&x=1#frag", 2048), "https://site.test/p?token=…&x=1");
	});

	test("maskUrl masks email and token in path", () => {
		assert.equal(
			url(`https://site.test/u/jean@ex.test/${"k".repeat(40)}`, 2048),
			"https://site.test/u/[email]/[token]",
		);
	});

	test("maskUrl returns empty when unparsable", () => {
		assert.equal(url("not a url", 2048), "");
		assert.equal(url("javascript:alert(1)", 2048), "");
		assert.equal(url("http:///nohost", 2048), "");
		assert.equal(url("/relative/path", 2048), "");
		assert.equal(url("", 2048), "");
	});

	test("maskText truncates by code points", () => {
		const out = text("é😀".repeat(3000), 5000);
		assert.equal(Array.from(out).length, 5000);
		assert.equal(out, out.toWellFormed());
	});

	test("maskText replaces lone surrogates", () => {
		const out = text("bad \uD800 chars", 100);
		assert.equal(out, out.toWellFormed());
		assert.equal(out, "bad ? chars");
	});

	test("maskText truncates after masking so no token fragment survives", () => {
		assert.ok(!text(`x ${"a".repeat(40)}`, 10).includes("aaaa"));
	});

	test("maskUrl masks percent-encoded email in path", () => {
		assert.equal(url("https://h.test/path/jean%40ex.test", 2048), "https://h.test/path/[email]");
	});

	test("maskUrl masks percent-encoded email in query name", () => {
		assert.equal(url("https://h.test/p?jean%40ex.test=1&ok=2", 2048), "https://h.test/p?[email]=1&ok=2");
	});

	test("maskText hostile email-like input is not lost", () => {
		const out = text(`Title a@${"a.".repeat(25000)}`, 255);
		assert.ok(out !== "" && out.startsWith("Title "), "input was dropped");
		assert.ok(Array.from(out).length <= 255);
		const masked = url(`https://h.test/a@${"a.".repeat(25000)}`, 2048);
		assert.ok(masked.startsWith("https://h.test/"), "url was dropped");
	});

	test("maskText handles non-strings and max 0", () => {
		assert.equal(text(null, 10), "");
		assert.equal(text(12345, 10), "12345");
		assert.equal(text("abc", 0), "");
	});

	test("maskText masks e-mails whose local part has combining marks or connector punctuation", () => {
		assert.equal(text("je\u0301an@ex.test", 100), "[email]");
		assert.equal(text("jean\u203Fx@ex.test", 100), "[email]");
	});

	test("maskUrl rejects invalid ports and drops an empty one", () => {
		assert.equal(url("http://h:abc/x", 2048), "");
		assert.equal(url("http://h:99999/x", 2048), "");
		assert.equal(url("https://h.test:65536/x", 2048), "");
		assert.equal(url("http://h:/x", 2048), "http://h/x");
		assert.equal(url("http://h:8080/x", 2048), "http://h:8080/x");
		assert.equal(url("http://[::1]:8080/x", 2048), "http://[::1]:8080/x");
		assert.equal(url("http://[::1]/x", 2048), "http://[::1]/x");
	});

	test("maskUrl turns invalid percent-encoded bytes into ?", () => {
		assert.equal(url("https://h.test/%FF", 2048), "https://h.test/?");
		assert.equal(url("https://h.test/%6A%65%61%6E%40%FFex.test", 2048), "https://h.test/jean@?ex.test");
		assert.equal(url("https://h.test/%C3%A9", 2048), "https://h.test/\u00e9");
	});
});

describe("sensitive query parameters", () => {
	test("other values stay readable, decoded", () => {
		assert.equal(url("https://demo.test/?mode=hub&capture=dom", 2048), "https://demo.test/?mode=hub&capture=dom");
		assert.equal(url("https://h.test/s?q=caf%C3%A9", 2048), "https://h.test/s?q=café");
	});

	test("a name that contains a listed word is masked, whatever its case or encoding", () => {
		assert.equal(url("https://h.test/?access_token=abc", 2048), "https://h.test/?access_token=…");
		assert.equal(url("https://h.test/?API_KEY=abc&X-Auth-Token=d", 2048), "https://h.test/?API_KEY=…&X-Auth-Token=…");
		assert.equal(url("https://h.test/?%74oken=abc", 2048), "https://h.test/?token=…");
		assert.ok(isMaskedParam("Access_Token", ["token"]));
		assert.ok(isMaskedParam("pass%77ord", ["password"]));
		assert.ok(!isMaskedParam("mode", DEFAULT_MASKED_PARAMS));
	});

	test("the listed words are the setting's, not the defaults", () => {
		const custom: MaskingSettings = { enabled: true, keys: ["order"] };
		assert.equal(maskUrl("https://h.test/?order=42&token=abc", 2048, custom), "https://h.test/?order=…&token=abc");
	});

	test("a decoded value keeps the characters that would change how the URL reads encoded", () => {
		assert.equal(url("https://h.test/?q=a%26b%3Dx%23y%20z", 2048), "https://h.test/?q=a%26b=x%23y%20z");
		assert.equal(url("https://h.test/?q=100%25", 2048), "https://h.test/?q=100%25");
	});

	test("a parameter without a value keeps its name only", () => {
		assert.equal(url("https://h.test/?debug&token", 2048), "https://h.test/?debug&token=…");
	});

	test("in free texts, listed parameters of embedded URLs are masked and the patterns still apply", () => {
		assert.equal(
			text("GET https://api.test/v1?mode=hub&session=abc failed for jean@ex.test", 500),
			"GET https://api.test/v1?mode=hub&session=… failed for [email]",
		);
	});

	test("a listed parameter nested in a readable value is masked, however deep or encoded", () => {
		assert.equal(
			url("https://site/login?next=%2Freset%3Ftoken%3DSECRET1", 2048),
			"https://site/login?next=/reset?token=…",
		);
		assert.equal(
			url("https://site/login?next=https%3A%2F%2Fo%2F%3Fa%3D1%26token%3DSECRET2", 2048),
			"https://site/login?next=https://o/?a=1%26token=…",
		);
		assert.equal(
			url("https://s.test/cb?state=https%3A%2F%2Fapp.test%2Fdone%3Fcode%3DXYZ%26x%3D1", 2048),
			"https://s.test/cb?state=https://app.test/done?code=…%26x=1",
		);
		assert.equal(url("https://s.test/?state=a%3D1%26session%3Dabc", 2048), "https://s.test/?state=a=1%26session=…");
		assert.equal(
			url("https://s.test/?r=https%3A%2F%2Fa%2F%3Fnext%3D%252Fb%253Ftoken%253DX", 2048),
			"https://s.test/?r=https://a/?next=/b?token=…",
		);
		assert.equal(
			url("https://s.test/?r=https%3A%2F%2Fa%2F%23access_token%3DX", 2048),
			"https://s.test/?r=https://a/%23access_token=…",
		);
		assert.equal(
			text("GET https://s.test/a?next=https://b.test/?token=abc&x=1", 500),
			"GET https://s.test/a?next=https://b.test/?token=…&x=1",
		);
	});

	test("a URL in a free text loses its fragment and credentials, like the page URL", () => {
		assert.equal(
			text("see https://site/cb#access_token=SECRETA&x=1 and https://u:pw@site/", 500),
			"see https://site/cb and https://site/",
		);
		assert.equal(text("at file:///C:/app/main.js:10:5", 500), "at file:///C:/app/main.js:10:5");
	});

	test("a parameter name is checked as it is written out", () => {
		assert.equal(url("https://s.test/?tok%00en=abc", 2048), "https://s.test/?token=…");
		assert.equal(url("https://s.test/?a%3Db=1&c%26d=2", 2048), "https://s.test/?a%3Db=1&c%26d=2");
	});

	test("masking again changes nothing, whatever the URL holds", () => {
		for (const raw of [
			"https://site/login?next=https%3A%2F%2Fo%2F%3Fa%3D1%26token%3DSECRET2",
			"https://s.test/?r=https%3A%2F%2Fa%2F%3Fnext%3D%252Fb%253Ftoken%253DX",
			"https://s.test/?tok%00en=abc&a%3Db=1&q=100%25&p=a%2525b",
		]) {
			const once = url(raw, 2048);
			assert.equal(url(once, 2048), once, raw);
			assert.equal(text(once, 2048), once, raw);
		}
	});

	test("disabled: nothing is rewritten, only lone surrogates and the length", () => {
		const raw = "https://u:p@h.test/a%40b?token=abc&mode=hub#frag";
		assert.equal(maskUrl(raw, 2048, off), raw);
		assert.equal(maskUrl(raw, 10, off), "https://u:");
		assert.equal(maskText("Bearer abc jean@ex.test \uD800", 100, off), "Bearer abc jean@ex.test ?");
	});
});

describe("maskContext", () => {
	const raw = (): ReportContext => ({
		schema_version: 1,
		widget_version: "0.1.0",
		url: "https://site.test/p?token=abc&mode=hub",
		title: "Mail jean@ex.test",
		locale: "fr-FR",
		timezone: "Europe/Paris",
		user_agent: "UA/1.0",
		viewport: "1280x720",
		element: {
			selector: "#a",
			tag: "a",
			role: "link",
			name: "Open https://h.test/?code=123&tab=2",
			text: "Bearer abc",
			rect: { x: 0, y: 0, width: 1, height: 1 },
		},
		console: [{ level: "error", message: "failed for jean@ex.test", at: "2026-11-24T10:00:00.000Z" }],
		network: [{ method: "GET", url: "https://api.test/x?auth=1&page=2", status: 500, at: "" }],
		capture: { method: "dom", masked: false },
		metadata: { note: "jean@ex.test" },
	});

	test("masks every field the widget masks, and leaves metadata and capture alone", () => {
		const out = maskContext(raw(), on);
		assert.equal(out.url, "https://site.test/p?token=…&mode=hub");
		assert.equal(out.title, "Mail [email]");
		assert.equal(out.element?.name, "Open https://h.test/?code=…&tab=2");
		assert.equal(out.element?.text, "Bearer [token]");
		assert.equal(out.console[0]?.message, "failed for [email]");
		assert.equal(out.network[0]?.url, "https://api.test/x?auth=…&page=2");
		assert.deepEqual(out.metadata, { note: "jean@ex.test" });
		assert.deepEqual(out.capture, { method: "dom", masked: false });
	});

	test("is idempotent and bounded", () => {
		const once = maskContext(raw(), on);
		assert.deepEqual(maskContext(once, on), once);
		const long = { ...raw(), title: "ab ".repeat(limits.titleLength), element: null };
		assert.equal(Array.from(maskContext(long, on).title).length, limits.titleLength);
	});

	test("disabled: the context is returned unchanged", () => {
		const context = raw();
		assert.equal(maskContext(context, off), context);
	});
});

describe("setting values", () => {
	test("normalizeMaskedParam trims and lowercases, and refuses what cannot be a parameter name", () => {
		assert.equal(normalizeMaskedParam("  Api_Key "), "api_key");
		for (const bad of ["", "   ", "a b", "a&b", "a=b", "a#b", "a?b", "x".repeat(limits.maskedParamLength + 1)]) {
			assert.equal(normalizeMaskedParam(bad), null, bad);
		}
		assert.equal(normalizeMaskedParam("x".repeat(limits.maskedParamLength)), "x".repeat(limits.maskedParamLength));
	});

	test("the defaults are the suggested list, enabled", () => {
		assert.deepEqual(DEFAULT_MASKED_PARAMS, ["token", "key", "secret", "password", "session", "auth", "code", "email"]);
		assert.deepEqual(DEFAULT_MASKING, { enabled: true, keys: DEFAULT_MASKED_PARAMS });
	});

	test("parseWidgetSettings accepts a valid answer and refuses bad shapes", () => {
		const masking = { enabled: true, keys: ["token", "order"] };
		assert.deepEqual(parseWidgetSettings({ masking }), { masking });
		assert.deepEqual(parseWidgetSettings({ masking: { enabled: false, keys: [] } }), {
			masking: { enabled: false, keys: [] },
		});
		for (const bad of [
			null,
			"x",
			{},
			{ masking: null },
			{ masking: { enabled: "yes", keys: [] } },
			{ masking: { enabled: true } },
			{ masking: { enabled: true, keys: "token" } },
			{ masking: { enabled: true, keys: [1] } },
			{ masking: { enabled: true, keys: ["a b"] } },
			{ masking: { enabled: true, keys: Array.from({ length: limits.maskedParams + 1 }, (_, i) => `k${i}`) } },
		]) {
			assert.equal(parseWidgetSettings(bad), null, JSON.stringify(bad));
		}
	});
});
