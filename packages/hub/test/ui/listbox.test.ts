import { describe, expect, it } from "vitest";
import { searchable, typeAheadIndex } from "../../src/ui/listbox.js";

const LABELS = ["Newest first", "Oldest first", "Highest priority first", "Normal"];

describe("searchable", () => {
	it("compares texts in lowercase and without accents", () => {
		expect(searchable("Élevée")).toBe("elevee");
	});
});

describe("typeAheadIndex", () => {
	it("finds the first option starting with the typed letter after the active one", () => {
		expect(typeAheadIndex(LABELS, "o", 0)).toBe(1);
		expect(typeAheadIndex(LABELS, "h", 0)).toBe(2);
	});

	it("cycles through the options starting with a letter typed again", () => {
		expect(typeAheadIndex(LABELS, "n", 0)).toBe(3);
		expect(typeAheadIndex(LABELS, "nn", 3)).toBe(0);
	});

	it("stays on the active option while it still matches the typed word", () => {
		expect(typeAheadIndex(LABELS, "ne", 0)).toBe(0);
		expect(typeAheadIndex(LABELS, "no", 0)).toBe(3);
	});

	it("ignores case and accents, and gives null when nothing starts with the text", () => {
		expect(typeAheadIndex(["Basse", "Élevée"], "E", 0)).toBe(1);
		expect(typeAheadIndex(LABELS, "x", 0)).toBeNull();
	});
});
