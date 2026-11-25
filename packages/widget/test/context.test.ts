import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_MASKING } from "@fixthisplz/schema";
import schema from "@fixthisplz/schema/report.schema.json" with { type: "json" };
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { test } from "vitest";
import { buildDraft } from "../src/lib/report.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
	version: string;
};
const ajv = new Ajv2020({ strict: true, allErrors: true });
addFormats(ajv);
const validateContext = ajv.compile(schema);

/** A draft as the dialog builds it, with every optional part present. */
const draft = (metadata?: Record<string, string>) =>
	buildDraft({
		description: "The pay button does nothing",
		reporterEmail: "",
		element: {
			selector: "#checkout > button:nth-of-type(2)",
			tag: "button",
			role: "button",
			name: "Pay now",
			text: "Pay now",
			rect: { x: 640.5, y: 412, width: 120, height: 40 },
		},
		diagnostics: {
			console: [{ level: "error", message: "TypeError: x is undefined", at: "2026-11-24T10:00:00.000Z" }],
			network: [
				{ method: "POST", url: "https://shop.test/api/pay?card=1", status: 500, at: "2026-11-24T10:00:01.000Z" },
			],
		},
		env: {
			href: "https://shop.test/cart?coupon=SAVE10#top",
			title: "Cart",
			locale: "fr-FR",
			timezone: "Europe/Paris",
			userAgent: "Mozilla/5.0",
			viewport: "1280x720",
		},
		metadata,
		screenshot: true,
		capture: { method: "tab", masked: true },
		masking: DEFAULT_MASKING,
	});

test("a context built by the widget validates against report.schema.json", () => {
	const { context } = draft({ app_version: "2.3.1", tenant: "acme" });
	assert.ok(validateContext(context), JSON.stringify(validateContext.errors));
	assert.equal(context.schema_version, 1);
	assert.equal(context.widget_version, version, "the package version, injected at build time");
	assert.deepEqual(context.metadata, { app_version: "2.3.1", tenant: "acme" });
	assert.ok(!("plugin_version" in context) && !("wp_page" in context));
});

test("metadata values are cut to 500 characters, never split inside a character, and stay valid", () => {
	const { context } = draft({ long: "é".repeat(600) });
	assert.equal(Array.from(context.metadata?.long ?? "").length, 500);
	assert.ok(validateContext(context), JSON.stringify(validateContext.errors));
});

test("metadata is left out when the host gave none", () => {
	assert.ok(!("metadata" in draft().context));
	assert.ok(!("metadata" in draft({}).context));
	assert.ok(validateContext(draft().context));
});
