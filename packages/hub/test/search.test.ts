import { describe, expect, it } from "vitest";
import { searchQuery } from "../src/server/search.js";

describe("searchQuery", () => {
	it("quotes every word and matches the last one as a prefix", () => {
		expect(searchQuery("pay button")).toBe('"pay" "button"*');
	});

	it("keeps letters and digits of any script, accents included", () => {
		expect(searchQuery("écran  Größe 404")).toBe('"écran" "Größe" "404"*');
		expect(searchQuery("écran")).toBe('"écran"*');
	});

	it("splits on punctuation, so FTS5 syntax and quotes are only separators", () => {
		expect(searchQuery('"a" OR b* -c NEAR(d) col:e ^f')).toBe('"a" "OR" "b" "c" "NEAR" "d" "col" "e" "f"*');
		expect(searchQuery("/cart?coupon=x")).toBe('"cart" "coupon" "x"*');
		expect(searchQuery("a\u0000b")).toBe('"a" "b"*');
	});

	it("is undefined when there is no word to search", () => {
		expect(searchQuery("")).toBeUndefined();
		expect(searchQuery('  " * - ( ) ')).toBeUndefined();
	});
});
