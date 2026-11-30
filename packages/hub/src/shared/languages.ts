// Without Zod, so the dashboard bundles it alone.

/** The languages of the dashboard and the e-mails (spec §9, §10.1). */
export const LANGUAGES = ["en", "fr"] as const;

export type Language = (typeof LANGUAGES)[number];

/** Each language's name in itself, as a language picker shows it whatever the page's language. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: "English", fr: "Français" };

const isLanguage = (tag: string): tag is Language => (LANGUAGES as readonly string[]).includes(tag);

/** The supported languages an `Accept-Language` header names, best first (`fr-CA` counts as `fr`; `q=0` refuses). */
function browserLanguages(acceptLanguage: string): Language[] {
	return acceptLanguage
		.split(",")
		.map((part) => {
			const [tag = "", ...parameters] = part.trim().split(";");
			const quality = parameters.map((parameter) => /^\s*q=([\d.]+)\s*$/.exec(parameter)?.[1]).find(Boolean);
			return { language: tag.split("-")[0]?.toLowerCase() ?? "", quality: quality === undefined ? 1 : Number(quality) };
		})
		.filter(({ quality }) => quality > 0)
		.sort((a, b) => b.quality - a.quality)
		.map(({ language }) => language)
		.filter(isLanguage);
}

/**
 * The language to answer in (spec §9): the person's choice, else the browser's best supported one, else the hub's
 * default.
 */
export function pickLanguage({
	chosen,
	acceptLanguage,
	hubDefault,
}: {
	chosen: Language | null;
	acceptLanguage: string | undefined;
	hubDefault: Language;
}): Language {
	return chosen ?? browserLanguages(acceptLanguage ?? "")[0] ?? hubDefault;
}
