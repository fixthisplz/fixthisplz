// What a spreadsheet may read as the start of a formula (OWASP's CSV injection list).
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV field: always quoted, quotes doubled, and an apostrophe before a value a spreadsheet would run as a formula.
 */
export function csvCell(value: string): string {
	const safe = FORMULA_START.test(value) ? `'${value}` : value;
	return `"${safe.replaceAll('"', '""')}"`;
}

/**
 * A CSV file: UTF-8 byte order mark (so spreadsheets read the accents), `;` between fields, CRLF after each line.
 * `;` is what a French-locale spreadsheet splits on when it opens the file; one whose locale uses `,` needs its
 * import step. A `sep=` line would fix both but makes Excel ignore the byte order mark.
 */
export function toCsv(rows: string[][]): string {
	return `﻿${rows.map((row) => `${row.map(csvCell).join(";")}\r\n`).join("")}`;
}
