import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { resolveLanguage, translator } from "../src/lib/i18n.js";
import { catalogs } from "../src/lib/messages.js";

afterEach(() => {
	vi.unstubAllGlobals();
});

function page(htmlLang: string, browser: string): void {
	vi.stubGlobal("document", { documentElement: { lang: htmlLang } });
	vi.stubGlobal("navigator", { language: browser });
}

test("the French catalog covers every English key, with no empty label", () => {
	assert.deepEqual(Object.keys(catalogs.fr).sort(), Object.keys(catalogs.en).sort());
	for (const catalog of [catalogs.en, catalogs.fr]) {
		assert.deepEqual(
			Object.entries(catalog).filter(([, label]) => label.trim() === ""),
			[],
		);
	}
	assert.equal(catalogs.fr.fileNamePrefix, "signalement");
	assert.equal(catalogs.en.fileNamePrefix, "bug-report");
});

test("the language comes from the locale option, then <html lang>, then the browser, then English", () => {
	page("fr-FR", "en-US");
	assert.equal(resolveLanguage("en-GB"), "en");
	assert.equal(resolveLanguage(undefined), "fr");
	page("", "fr-CA");
	assert.equal(resolveLanguage(undefined), "fr");
	page("", "");
	assert.equal(resolveLanguage(undefined), "en");
	page("FR_be", "");
	assert.equal(resolveLanguage(undefined), "fr");
});

test("a language without a catalog gets English, even when a later source has one", () => {
	page("fr", "fr");
	assert.equal(resolveLanguage("de-DE"), "en");
	page("de", "fr");
	assert.equal(resolveLanguage(undefined), "en");
});

test("labels fall back per key to English, and messages override any label in any language", () => {
	const partial = { en: catalogs.en, fr: { submit: "Envoyer" } };
	const t = translator(partial, "fr", { cancel: "Fermer la fenêtre", close: "" });
	assert.equal(t("submit"), "Envoyer");
	assert.equal(t("done"), "Done", "missing French label: English");
	assert.equal(t("cancel"), "Fermer la fenêtre", "override");
	assert.equal(t("close"), "Close", "an empty override counts as missing");
	assert.equal(translator(catalogs, "fr", {})("buttonLabel"), "Signaler un bug");
	assert.equal(translator(catalogs, "fr", { buttonLabel: "Un souci ?" })("buttonLabel"), "Un souci ?");
});
