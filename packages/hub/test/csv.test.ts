import { describe, expect, it } from "vitest";
import { csvCell, toCsv } from "../src/server/csv.js";

describe("csvCell", () => {
	it("quotes every value, doubling its quotes", () => {
		expect(csvCell("plain")).toBe('"plain"');
		expect(csvCell('say "hi", then\r\nleave')).toBe('"say ""hi"", then\r\nleave"');
		expect(csvCell("")).toBe('""');
	});

	it.each(["=1+1", "+33 6", "-2", "@SUM(A1)", "\tx", "\rx"])(
		"prefixes %j with an apostrophe so a spreadsheet never reads it as a formula",
		(value) => {
			expect(csvCell(value)).toBe(`"'${value}"`);
		},
	);

	it("leaves a formula character that does not start the value", () => {
		expect(csvCell("a=b")).toBe('"a=b"');
		expect(csvCell(" =1")).toBe('" =1"');
	});
});

describe("toCsv", () => {
	it("starts with a UTF-8 byte order mark, separates with semicolons and ends every line with CRLF", () => {
		expect(
			toCsv([
				["a", "b"],
				["é", "=x"],
			]),
		).toBe('﻿"a";"b"\r\n"é";"\'=x"\r\n');
	});
});
