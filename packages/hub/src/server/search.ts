// A word as SQLite's unicode61 tokenizer sees one: letters (with their combining marks) and digits.
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/**
 * The FTS5 query for what someone typed in the search field: every word quoted, all of them required, the last one as a
 * prefix (it may still be being typed). Anything else is a separator, so no input is an FTS5 syntax error; undefined
 * when there is no word.
 */
export function searchQuery(text: string): string | undefined {
	const words = text.match(WORD);
	if (!words) return undefined;
	return `${words.map((word) => `"${word}"`).join(" ")}*`;
}
