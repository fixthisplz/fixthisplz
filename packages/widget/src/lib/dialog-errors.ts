/* Errors of the report dialog (spec 5, step 5): what the visitor reads and where focus goes. No DOM access. */
import { errorCodes } from "@fixthisplz/schema";
import type { Translate } from "./dom.js";

/**
 * A refusal shown in the dialog: message ('' when a field error is already shown) and the element to focus.
 * offerDownloads: the report may not get through by editing the form and sending again (network, server, closed
 * endpoint), so the dialog offers it as files; a refusal the visitor can fix (a 422, a field error) does not.
 */
export class LocalError extends Error {
	readonly focusTarget: HTMLElement | null;
	readonly keepCaptcha: boolean;
	readonly offerDownloads: boolean;

	constructor(message: string, focusTarget: HTMLElement | null, { keepCaptcha = false, offerDownloads = false } = {}) {
		super(message);
		this.focusTarget = focusTarget;
		this.keepCaptcha = keepCaptcha; // the visitor may be solving the challenge: do not reset it
		this.offerDownloads = offerDownloads;
	}
}

/** Whether the visitor can fix a refusal with this status and protocol code from the form (no downloads then). */
export function isFixable(status: number, body: unknown): boolean {
	const code = body && typeof body === "object" && "code" in body ? body.code : "";
	return status === 422 || (status === 403 && code === errorCodes.captchaFailed.code);
}

/**
 * What the visitor reads when the server refuses a report.
 * @param status HTTP status of the refused request.
 * @param body Parsed JSON body ({ code, message }, protocol v1), or null when unreadable.
 * @param t Label lookup.
 * @returns A 422 shows the server's own validation text; anything unknown gets the generic label.
 */
export function serverMessage(status: number, body: unknown, t: Translate): string {
	const fields: { code?: unknown; message?: unknown } = body && typeof body === "object" ? body : {};
	const code = typeof fields.code === "string" ? fields.code : "";
	const serverText = typeof fields.message === "string" ? fields.message : "";
	switch (status) {
		case 403:
			if (code === errorCodes.notAllowed.code) {
				return t("errorNotAllowed");
			}
			return code === errorCodes.captchaFailed.code ? t("errorCaptcha") : t("errorGeneric");
		case 404:
			return code === errorCodes.disabled.code ? t("errorDisabled") : t("errorGeneric");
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
