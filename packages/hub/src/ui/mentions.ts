/** Someone a note can mention, or does. */
export interface MentionPerson {
	id: string;
	name: string;
}

/** An `@` being typed: where it stands in the text, and what follows it up to the caret. */
export interface MentionQuery {
	start: number;
	query: string;
}

/**
 * The mention being typed at `caret`: the last `@` before it, at the start of the text or after a space (not in an
 * e-mail address), with no line break or other `@` between them. Null when there is none.
 */
export function mentionAt(text: string, caret: number): MentionQuery | null {
	const start = text.lastIndexOf("@", caret - 1);
	if (start === -1 || (start > 0 && !/\s/.test(text[start - 1] ?? ""))) return null;
	const query = text.slice(start + 1, caret);
	return /[\n@]/.test(query) ? null : { start, query };
}

/** The text once `name` replaces the mention typed up to `caret`, as `@Name `, and the caret after it. */
export function insertMention(
	text: string,
	mention: MentionQuery,
	caret: number,
	name: string,
): { text: string; caret: number } {
	const before = `${text.slice(0, mention.start)}@${name} `;
	return { text: `${before}${text.slice(caret)}`, caret: before.length };
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `@Name` for each name, longest first, not followed by a letter or digit (so `@Ada` is not `@Ada Lovelace`'s start). */
function mentionPattern(names: string[]): RegExp {
	const alternatives = [...new Set(names)].toSorted((a, b) => b.length - a.length).map(escaped);
	return new RegExp(`@(${alternatives.join("|")})(?![\\p{L}\\p{N}])`, "gu");
}

/** The ids of the `picked` people whose `@Name` is still in `body`, once each, in the order they were picked. */
export function mentionsIn(body: string, picked: MentionPerson[]): string[] {
	if (picked.length === 0) return [];
	const named = new Set(Array.from(body.matchAll(mentionPattern(picked.map(({ name }) => name))), (match) => match[1]));
	return [...new Set(picked.filter(({ name }) => named.has(name)).map(({ id }) => id))];
}

/** A note as runs of text, the `@Name` of each person it `mentions` marked, to be drawn highlighted. */
export function splitMentions(body: string, mentions: MentionPerson[]): { text: string; mention?: true }[] {
	if (mentions.length === 0) return [{ text: body }];
	const parts: { text: string; mention?: true }[] = [];
	let from = 0;
	for (const match of body.matchAll(mentionPattern(mentions.map(({ name }) => name)))) {
		if (match.index > from) parts.push({ text: body.slice(from, match.index) });
		parts.push({ text: match[0], mention: true });
		from = match.index + match[0].length;
	}
	if (from < body.length) parts.push({ text: body.slice(from) });
	return parts;
}
