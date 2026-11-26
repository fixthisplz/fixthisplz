import { describe, expect, it } from "vitest";
import { insertMention, mentionAt, mentionsIn, splitMentions } from "../../src/ui/mentions.js";

const ada = { id: "u1", name: "Ada Lovelace" };
const ines = { id: "u2", name: "Inès" };
const adam = { id: "u3", name: "Ada" };

describe("mentionAt", () => {
	it("finds an @ typed at the start of the note", () => {
		expect(mentionAt("@Ad", 3)).toEqual({ start: 0, query: "Ad" });
	});

	it("finds an @ typed after a space, in the middle of the text", () => {
		expect(mentionAt("Ask @In please", 7)).toEqual({ start: 4, query: "In" });
	});

	it("keeps accents and spaces in what is typed after the @", () => {
		expect(mentionAt("@Iné", 4)).toEqual({ start: 0, query: "Iné" });
		expect(mentionAt("@Ada Lo", 7)).toEqual({ start: 0, query: "Ada Lo" });
	});

	it("finds nothing in an e-mail address, across a line break, or without an @", () => {
		expect(mentionAt("ada@example", 11)).toBeNull();
		expect(mentionAt("@Ada\nthanks", 11)).toBeNull();
		expect(mentionAt("Thanks", 6)).toBeNull();
	});
});

describe("insertMention", () => {
	it("replaces what was typed after the @ with the name and a space, the caret after them", () => {
		const text = "Ask @In please";
		expect(insertMention(text, { start: 4, query: "In" }, 7, ines.name)).toEqual({
			text: "Ask @Inès  please",
			caret: 10,
		});
	});

	it("inserts at the start of the note", () => {
		expect(insertMention("@", { start: 0, query: "" }, 1, ada.name)).toEqual({ text: "@Ada Lovelace ", caret: 14 });
	});
});

describe("mentionsIn", () => {
	it("keeps the people whose @Name is still in the body, once each", () => {
		expect(mentionsIn("@Inès and @Ada Lovelace, @Inès again", [ines, ada, ines])).toEqual(["u2", "u1"]);
	});

	it("drops a mention removed from the text", () => {
		expect(mentionsIn("@Ada Lovelace", [ada, ines])).toEqual(["u1"]);
	});

	it("does not take a longer name for a shorter one", () => {
		expect(mentionsIn("@Ada Lovelace", [adam, ada])).toEqual(["u1"]);
		expect(mentionsIn("@Ada, @Ada Lovelace", [adam, ada])).toEqual(["u3", "u1"]);
	});
});

describe("splitMentions", () => {
	it("cuts a note into its text and the mentions it holds", () => {
		expect(splitMentions("Ask @Inès, then @Ada Lovelace.", [ines, ada])).toEqual([
			{ text: "Ask " },
			{ text: "@Inès", mention: true },
			{ text: ", then " },
			{ text: "@Ada Lovelace", mention: true },
			{ text: "." },
		]);
	});

	it("leaves a note without mentions whole", () => {
		expect(splitMentions("@Bob is not mentioned", [])).toEqual([{ text: "@Bob is not mentioned" }]);
	});
});
