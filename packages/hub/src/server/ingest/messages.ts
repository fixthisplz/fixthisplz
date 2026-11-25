import { type errorCodes, limits } from "@fixthisplz/schema";

/** The languages the public endpoint answers in (spec §7.1): the reporter reads its 422 messages. */
export type SubmissionLocale = "en" | "fr";

const count = (locale: SubmissionLocale, value: number) => new Intl.NumberFormat(locale).format(value);
const MEGABYTES = limits.screenshotBytes / (1024 * 1024);

const english = {
	unreadable: "The report could not be read. Reload the page and try again.",
	description: `The description is required (${count("en", limits.descriptionLength)} characters maximum).`,
	email: "The contact e-mail address is not valid.",
	contextTooLarge: "The report context is too large.",
	contextInvalid: "The report context is missing or malformed.",
	screenshotType: "The screenshot must be a JPEG image.",
	screenshotTooLarge: `The screenshot is too large (${MEGABYTES} MB maximum).`,
	requestTooLarge: "The report is too large to be sent.",
	disabled: "Reporting is switched off for this site.",
	notAllowed: "This site may not send reports to this hub.",
	rateLimited: "Too many reports. Please try again later.",
	storeFailed: "The screenshot could not be stored.",
	saveFailed: "The report could not be saved.",
};

/** What a refusal says; one text per language. */
export type SubmissionMessage = keyof typeof english;

const messages: Record<SubmissionLocale, Record<SubmissionMessage, string>> = {
	en: english,
	fr: {
		unreadable: "Le signalement n’a pas pu être lu. Rechargez la page et réessayez.",
		description: `La description est requise (${count("fr", limits.descriptionLength)} caractères maximum).`,
		email: "L’adresse e-mail de contact n’est pas valide.",
		contextTooLarge: "Le contexte du signalement est trop volumineux.",
		contextInvalid: "Le contexte du signalement est absent ou mal formé.",
		screenshotType: "La capture d’écran doit être une image JPEG.",
		screenshotTooLarge: `La capture d’écran est trop volumineuse (${MEGABYTES} Mo maximum).`,
		requestTooLarge: "Le signalement est trop volumineux pour être envoyé.",
		disabled: "Le signalement est désactivé pour ce site.",
		notAllowed: "Ce site ne peut pas envoyer de signalements à ce hub.",
		rateLimited: "Trop de signalements. Réessayez plus tard.",
		storeFailed: "La capture d’écran n’a pas pu être enregistrée.",
		saveFailed: "Le signalement n’a pas pu être enregistré.",
	},
};

/** The protocol v1 errors the hub answers: every one of `errorCodes` but the captcha's, unused in V1 (spec §7.1). */
export type HubProtocolError = (typeof errorCodes)[Exclude<
	keyof typeof errorCodes,
	"captchaFailed" | "captchaUnavailable"
>];

/** A protocol v1 error with the text to send. */
export interface Refusal<E extends HubProtocolError = HubProtocolError> {
	error: E;
	message: SubmissionMessage;
}

export function submissionMessage(message: SubmissionMessage, locale: SubmissionLocale): string {
	return messages[locale][message];
}

/** The reporter's language from `Accept-Language`: the preferred one of English and French, English otherwise. */
export function submissionLocale(acceptLanguage: string | undefined): SubmissionLocale {
	const ranges = (acceptLanguage ?? "").split(",").map((entry, index) => {
		const [range = "", ...parameters] = entry.trim().toLowerCase().split(";");
		const weight = parameters.map((parameter) => parameter.trim()).find((parameter) => parameter.startsWith("q="));
		return { language: range.split("-")[0], quality: weight ? Number(weight.slice(2)) : 1, index };
	});
	const preferred = ranges
		.filter((range) => range.quality > 0 && (range.language === "en" || range.language === "fr"))
		.toSorted((a, b) => b.quality - a.quality || a.index - b.index)[0];
	return preferred?.language === "fr" ? "fr" : "en";
}
