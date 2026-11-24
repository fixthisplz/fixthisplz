/* Sends a report (spec 5.3, 6.1): to the endpoint as protocol v1 multipart, or to the host's onSubmit callback.
 * Resolves with the report number to show ('' when there is none); rejects with a LocalError to show, which offers the
 * downloads unless the visitor can fix the refusal in the form. */

import type { Submission, SubmitTarget } from "../options.js";
import { isFixable, LocalError, serverMessage } from "./dialog-errors.js";
import type { Translate } from "./dom.js";

const numberOf = (data: unknown): string =>
	data && typeof data === "object" && "number" in data && typeof data.number === "string" ? data.number : "";

/**
 * @param honeypot Value of the hidden `website` field. When set, the report is dropped as the protocol does: the
 *   endpoint gets it and answers a fake success; onSubmit is not called and the widget shows a success.
 */
export async function sendReport(
	target: SubmitTarget,
	submission: Submission,
	honeypot: string,
	t: Translate,
): Promise<string> {
	if ("onSubmit" in target) {
		if (honeypot !== "") {
			return "";
		}
		try {
			return numberOf(await target.onSubmit(submission));
		} catch {
			throw new LocalError(t("errorGeneric"), null, { offerDownloads: true });
		}
	}

	const body = new FormData();
	body.append("description", submission.description);
	body.append("context", JSON.stringify(submission.context));
	if (submission.reporterEmail) body.append("reporter_email", submission.reporterEmail);
	body.append("website", honeypot);
	if (submission.captchaToken) body.append("captcha_token", submission.captchaToken);
	if (submission.screenshot) body.append("screenshot", submission.screenshot, "capture.jpg");

	let response: Response;
	try {
		response = await fetch(target.endpoint, {
			method: "POST",
			body,
			headers: target.headers,
			credentials: target.credentials,
		});
	} catch {
		throw new LocalError(t("errorGeneric"), null, { offerDownloads: true });
	}
	const data: unknown = await response.json().catch(() => null); // no body, or not JSON
	if (response.status === 201 && data && typeof data === "object") {
		return numberOf(data);
	}
	// Any other answer, even a 2xx (a login page after a redirect), did not store the report.
	if (response.ok) {
		throw new LocalError(t("errorGeneric"), null, { offerDownloads: true });
	}
	throw new LocalError(serverMessage(response.status, data, t), null, {
		offerDownloads: !isFixable(response.status, data),
	});
}
