import { describe, expect, it } from "vitest";
import { optionsToPick, searchable, typeAheadIndex } from "../../src/ui/listbox.js";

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

describe("optionsToPick", () => {
	const option = (value: string, label: string) => ({ value, label });
	const OPTIONS = [option("1", "Boulangerie Martin"), option("2", "Docs"), option("3", "Café Élan")];
	const values = (list: { value: string }[]) => list.map((entry) => entry.value);

	it("offers every option not chosen yet, in the list's order, while nothing is typed", () => {
		expect(values(optionsToPick(OPTIONS, ["2"], ""))).toEqual(["1", "3"]);
		expect(values(optionsToPick(OPTIONS, [], "  "))).toEqual(["1", "2", "3"]);
	});

	it("keeps the options whose label contains the typed text, ignoring case, accents and outer spaces", () => {
		expect(values(optionsToPick(OPTIONS, [], " MARTIN "))).toEqual(["1"]);
		expect(values(optionsToPick(OPTIONS, [], "cafe el"))).toEqual(["3"]);
		expect(values(optionsToPick(OPTIONS, [], "o"))).toEqual(["1", "2"]);
	});

	it("never offers a chosen option, even when its label matches", () => {
		expect(optionsToPick(OPTIONS, ["2"], "docs")).toEqual([]);
	});
});
