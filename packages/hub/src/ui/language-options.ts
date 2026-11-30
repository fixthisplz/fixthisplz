import { LANGUAGE_NAMES, LANGUAGES } from "../shared/languages.js";
import type { SelectOption } from "./Select.js";

/** Every language of the dashboard as `Select` options, each named in itself and marked with its `lang`. */
export const languageOptions: SelectOption[] = LANGUAGES.map((language) => ({
	value: language,
	label: LANGUAGE_NAMES[language],
	lang: language,
}));
