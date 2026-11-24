/* Translations (spec 6.4): locale resolution, per-key fallback to English, host overrides. Only the button's labels
 * are here, in the entry chunk; the reporter's catalogs (messages.ts) load with the reporter. */

import type { ReporterMessageKey } from "./messages.js";

const en = {
	/** Name and tooltip of the floating button. */
	buttonLabel: "Report a bug",
	loading: "Loading…",
	errorLoad: "The bug reporter could not be loaded.",
};

/** A key of the entry labels (the button). */
type LoaderMessageKey = keyof typeof en;

/** Entry labels by language. */
export const loaderMessages = {
	en,
	fr: {
		buttonLabel: "Signaler un bug",
		loading: "Chargement…",
		errorLoad: "Le module de signalement de bugs n’a pas pu être chargé.",
	} satisfies Record<LoaderMessageKey, string>,
};

/** Any label of the widget. */
export type MessageKey = LoaderMessageKey | ReporterMessageKey;

/** Labels a host overrides with the `messages` option, by key. */
export type Messages = Partial<Record<MessageKey, string>>;

/** Labels by language. */
export type Catalogs = Readonly<Record<string, Messages>>;

/** Languages with a catalog. */
const LANGUAGES: readonly string[] = Object.keys(loaderMessages);

/**
 * The catalog language for the page: the `locale` option, else `<html lang>`, else `navigator.language`. The first
 * one present decides; a language without a catalog gets English. Reads the page: call it from init(), not on import.
 */
export function resolveLanguage(locale: string | undefined): string {
	const tag = locale || document.documentElement.lang || navigator.language || "";
	const language = tag.toLowerCase().split(/[-_]/)[0] ?? "";
	return LANGUAGES.includes(language) ? language : "en";
}

/** Label lookup: the host's override, else the language's label, else English. Empty strings count as missing. */
export const translator =
	(catalogs: Catalogs, language: string, overrides: Messages) =>
	(key: MessageKey): string =>
		overrides[key] || catalogs[language]?.[key] || catalogs.en?.[key] || "";
