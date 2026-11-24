import { describe, expect, it } from "vitest";
import { normalizeOrigin } from "../src/shared/origins.js";

describe("normalizeOrigin", () => {
	it.each([
		["https://example.com", "https://example.com"],
		["https://Example.COM/", "https://example.com"],
		["  https://www.example.com  ", "https://www.example.com"],
		["https://example.com:443", "https://example.com"],
		["http://example.com:80/", "http://example.com"],
		["https://example.com:8443", "https://example.com:8443"],
		["http://localhost:5173", "http://localhost:5173"],
		["http://127.0.0.1:8080", "http://127.0.0.1:8080"],
		["HTTPS://bücher.de", "https://xn--bcher-kva.de"],
	])("keeps %s as %s", (input, origin) => {
		expect(normalizeOrigin(input)).toBe(origin);
	});

	it.each([
		["", "empty"],
		["example.com", "no scheme"],
		["https://", "no host"],
		["ftp://example.com", "not http or https"],
		["javascript:alert(1)", "not http or https"],
		["file:///etc/passwd", "not http or https"],
		["https://example.com/shop", "a path"],
		["https://example.com/?page=1", "a query"],
		["https://example.com?", "an empty query"],
		["https://example.com#top", "a fragment"],
		["https://*.example.com", "a wildcard"],
		["*", "a wildcard"],
		["https://user:secret@example.com", "credentials"],
		[`https://${"a".repeat(2050)}.com`, "too long"],
	])("refuses %s (%s)", (input) => {
		expect(normalizeOrigin(input)).toBeUndefined();
	});
});
