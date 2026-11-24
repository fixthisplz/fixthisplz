/* Errors of the report dialog (spec 5, step 5): what the visitor reads and where focus goes. No DOM access. */
import type { Translate } from "./dom.js";

/** A refusal shown in the dialog: message ('' when a field error is already shown) and the element to focus. */
export class LocalError extends Error {
	readonly focusTarget: HTMLElement | null;
	readonly keepCaptcha: boolean;

	constructor(message: string, focusTarget: HTMLElement | null, { keepCaptcha = false } = {}) {
		super(message);
		this.focusTarget = focusTarget;
		this.keepCaptcha = keepCaptcha; // the visitor may be solving the challenge: do not reset it
	}
}

/**
 * What the visitor reads when the server refuses a report.
 * @param status HTTP status of the refused request.
 * @param body Parsed JSON body ({ code, message } from WordPress), or null when unreadable.
 * @param t Label lookup (config.i18n).
 * @returns A 422 shows the server's own validation text; anything unknown gets the generic label.
 */
export function serverMessage(status: number, body: unknown, t: Translate): string {
	const fields: { code?: unknown; message?: unknown } = body && typeof body === "object" ? body : {};
	const code = typeof fields.code === "string" ? fields.code : "";
	const serverText = typeof fields.message === "string" ? fields.message : "";
	switch (status) {
		case 403:
			if (code === "fixthisplz_not_allowed") {
				return t("errorNotAllowed");
			}
			return code === "fixthisplz_captcha_failed" ? t("errorCaptcha") : t("errorGeneric");
		case 404:
			return code === "fixthisplz_disabled" ? t("errorDisabled") : t("errorGeneric");
		case 413:
			return t("errorTooLarge");
		case 422:
			return serverText || t("errorInvalid");
		case 429:
			return t("errorRateLimit");
		case 503:
			return t("errorCaptchaUnavailable");
		default:
			return t("errorGeneric");
	}
}
