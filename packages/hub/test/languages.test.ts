import { describe, expect, it } from "vitest";
import { pickLanguage } from "../src/shared/languages.js";

describe("pickLanguage", () => {
	it("takes the person's choice first", () => {
		expect(pickLanguage({ chosen: "en", acceptLanguage: "fr-FR,fr;q=0.9", hubDefault: "fr" })).toBe("en");
	});

	it("takes the browser's best supported language without a choice", () => {
		expect(pickLanguage({ chosen: null, acceptLanguage: "de-DE,fr-CA;q=0.8,en;q=0.5", hubDefault: "en" })).toBe("fr");
		expect(pickLanguage({ chosen: null, acceptLanguage: "en;q=0.4, FR;q=0.9", hubDefault: "en" })).toBe("fr");
	});

	it("ignores a language the browser refuses (q=0)", () => {
		expect(pickLanguage({ chosen: null, acceptLanguage: "fr;q=0, de", hubDefault: "en" })).toBe("en");
	});

	it("falls back on the hub's default for an unsupported or missing browser language", () => {
		expect(pickLanguage({ chosen: null, acceptLanguage: "de-DE,es;q=0.5", hubDefault: "fr" })).toBe("fr");
		expect(pickLanguage({ chosen: null, acceptLanguage: undefined, hubDefault: "fr" })).toBe("fr");
		expect(pickLanguage({ chosen: null, acceptLanguage: "*", hubDefault: "en" })).toBe("en");
	});
});
