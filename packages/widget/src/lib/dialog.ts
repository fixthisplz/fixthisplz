/* Report dialog (spec 5, steps 3-5): accessible modal, exact technical context, optional screenshot,
 * anti-bot widget, guarded submit, confirmation and downloads. Every label comes from t(). */

import type { MaskingSettings } from "@fixthisplz/schema";
import type { Diagnostics } from "../loader.js";
import type { ExportFormat, Submission, WidgetConfig } from "../options.js";
import { type Captcha, CaptchaUnavailableError, mountCaptcha } from "./captcha.js";
import { LocalError } from "./dialog-errors.js";
import { buildDialog } from "./dialog-view.js";
import { activeElementOf, make, type Translate } from "./dom.js";
import { describeElement, summarizeElement } from "./element.js";
import { trapFocus } from "./focus-trap.js";
import type { InspectResult } from "./inspector.js";
import {
	buildDraft,
	DESCRIPTION_MAX,
	type Draft,
	download,
	readEnvironment,
	reportFileName,
	toJson,
	toMarkdown,
	toText,
} from "./report.js";
import { createShotController } from "./shot-controller.js";
import { sendReport } from "./submit.js";

const EXPORTS: Readonly<Record<ExportFormat, { mime: string; build: (draft: Draft, t: Translate) => string }>> = {
	md: { mime: "text/markdown;charset=utf-8", build: toMarkdown },
	json: { mime: "application/json;charset=utf-8", build: toJson },
	txt: { mime: "text/plain;charset=utf-8", build: toText },
};

/** Frozen copy: the panel, the request and the downloads all use the same diagnostics. */
function snapshotDiagnostics(diagnostics: Diagnostics): Diagnostics {
	return { console: diagnostics.console.map((e) => ({ ...e })), network: diagnostics.network.map((e) => ({ ...e })) };
}

/** What the visitor typed and did not send: given back to the next dialog. */
export interface UnsentText {
	description: string;
	email: string;
}

export interface OpenDialogOptions {
	config: WidgetConfig;
	t: Translate;
	/** The widget's shadow root, where the dialog goes. */
	ui: ShadowRoot;
	diagnostics: Diagnostics;
	/** The site's masking setting, read when the flow started: the preview, the request and the downloads use it. */
	masking: MaskingSettings;
	element: Element | null;
	onRetakeElement?: () => Promise<InspectResult>;
	/** Text a previous dialog was closed with, put back in the fields. */
	unsent?: UnsentText | null;
	/** Called once on close with the text not sent (null once the report is sent, or when nothing was typed). */
	onClose?: (unsent: UnsentText | null) => void;
}

/** The open dialog. */
export interface ReportDialog {
	/** Brings focus back into the dialog when it is elsewhere. */
	focus(): void;
	/** Closes it, as Cancel does. */
	close(): void;
}

export function openDialog({
	config,
	t,
	ui,
	diagnostics: liveDiagnostics,
	masking,
	element,
	onRetakeElement,
	unsent = null,
	onClose,
}: OpenDialogOptions): ReportDialog {
	const dlg = config.dialog;
	const { sensitiveSelectors } = config;

	const env = readEnvironment();
	const diagnostics = snapshotDiagnostics(liveDiagnostics);
	let target = element; // the element the report is about, null for the whole page
	let described = element ? describeElement(element, { sensitiveSelectors }) : null;
	let inFlight = false;
	let closed = false;

	const view = buildDialog({ t, dlg });
	const {
		root,
		panel,
		title,
		elementSummary,
		changeButton,
		description,
		counter,
		descriptionError,
		email,
		emailError,
	} = view;
	const {
		contextCode,
		honeypot,
		captchaBox,
		formError,
		errorDownloads,
		submitButton,
		form,
		success,
		successText,
		successDownloads,
	} = view;
	const capture = { method: dlg.captureMethod, mask: dlg.maskCapture, sensitiveSelectors };
	const shots = createShotController({
		view,
		t,
		ui,
		capture,
		highlight: () => target,
		isClosed: () => closed,
		onChange: refreshElement,
	});

	// ---- Draft --------------------------------------------------------------------------------------
	function currentDraft(): Draft {
		return buildDraft({
			description: description.value,
			reporterEmail: email ? email.value : "",
			element: described,
			diagnostics,
			env,
			metadata: config.metadata,
			screenshot: Boolean(shots.blob),
			capture: shots.info,
			masking,
		});
	}

	function refreshElement(): void {
		elementSummary.textContent = described ? summarizeElement(described) : t("wholePage");
		contextCode.textContent = JSON.stringify(currentDraft().context, null, 2);
	}

	function refreshCounter(): void {
		counter.textContent = `${Array.from(description.value).length} / ${DESCRIPTION_MAX}`;
	}

	// ---- Downloads ----------------------------------------------------------------------------------
	function fillDownloads(container: HTMLElement, draft: Draft): void {
		container.replaceChildren();
		for (const format of dlg.exportFormats) {
			const button = make("button", { type: "button", class: "fixthisplz-btn", text: `${t("download")} .${format}` });
			button.addEventListener("click", () => {
				const spec = EXPORTS[format];
				download(reportFileName(t("fileNamePrefix"), new Date(), format), spec.build(draft, t), spec.mime);
			});
			container.append(button);
		}
		if (shots.blob) {
			const blob = shots.blob;
			const button = make("button", { type: "button", class: "fixthisplz-btn", text: t("downloadScreenshot") });
			button.addEventListener("click", () =>
				download(reportFileName(t("fileNamePrefix"), new Date(), "jpg"), blob, "image/jpeg"),
			);
			container.append(button);
		}
		container.hidden = container.childElementCount === 0;
	}

	// ---- Errors -------------------------------------------------------------------------------------
	function showFieldError(node: HTMLElement, field: HTMLElement | null, message: string): void {
		node.textContent = message;
		node.hidden = message === "";
		field?.setAttribute("aria-invalid", message === "" ? "false" : "true");
	}

	/** Shows a refusal of the last attempt ('' hides it), with the downloads when the report could be lost. */
	function showFormError(message: string, offerDownloads = false): void {
		formError.textContent = message;
		formError.hidden = message === "";
		if (offerDownloads) {
			fillDownloads(errorDownloads, currentDraft()); // never lose the report
		} else {
			errorDownloads.hidden = true;
		}
	}

	// ---- Anti-bot -----------------------------------------------------------------------------------
	const captchaReady: Promise<Captcha | null> = config.captcha
		? mountCaptcha(captchaBox, config.captcha)
		: Promise.resolve(null);
	captchaBox.hidden = !config.captcha;

	// ---- Submit -------------------------------------------------------------------------------------
	function validate(draft: Draft): void {
		showFieldError(descriptionError, description, "");
		if (email) {
			showFieldError(emailError, email, "");
		}
		if (draft.description.trim() === "") {
			showFieldError(descriptionError, description, t("descriptionError"));
			throw new LocalError("", description);
		}
		if (email && email.value.trim() !== "" && !email.checkValidity()) {
			showFieldError(emailError, email, t("emailError"));
			throw new LocalError("", email);
		}
		if (draft.context.url === "") {
			throw new LocalError(t("errorPageUrl"), submitButton);
		}
		if (shots.capturing) {
			throw new LocalError(t("capturing"), submitButton);
		}
	}

	async function tokenFor(): Promise<string> {
		const captcha = await captchaReady;
		if (!captcha) {
			return "";
		}
		let token: string;
		try {
			token = await captcha.getToken();
		} catch (error) {
			throw new LocalError(
				error instanceof CaptchaUnavailableError ? t("errorCaptchaUnavailable") : t("errorGeneric"),
				submitButton,
			);
		}
		if (token === "") {
			// The visitor may be solving the challenge right now: do not reset it.
			throw new LocalError(t("errorCaptchaRequired"), captchaBox.querySelector("iframe") || submitButton, {
				keepCaptcha: true,
			});
		}
		return token;
	}

	function showSuccess(draft: Draft, number: string): void {
		const sent = { ...draft, number };
		form.hidden = true;
		success.hidden = false;
		title.textContent = t("sentTitle");
		const template = t("sentNumber");
		successText.textContent = number && template.includes("%s") ? template.replace("%s", number) : t("sentTitle");
		fillDownloads(successDownloads, sent);
		successText.focus();
	}

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (inFlight || closed) {
			return;
		}
		// Synchronous guard: a second click never reaches fetch.
		inFlight = true;
		submitButton.disabled = true;
		const draft = currentDraft();
		let tokenRequested = false;
		try {
			validate(draft);
			showFormError("");
			submitButton.textContent = t("sending");
			panel.setAttribute("aria-busy", "true");
			tokenRequested = true;
			const token = await tokenFor();

			const submission: Submission = {
				description: draft.description,
				context: draft.context,
				...(dlg.askEmail && draft.reporterEmail !== "" ? { reporterEmail: draft.reporterEmail } : {}),
				...(dlg.screenshot && shots.blob ? { screenshot: shots.blob } : {}),
				...(token ? { captchaToken: token } : {}),
			};
			const number = await sendReport(config.submit, submission, honeypot.value, t);
			if (closed) {
				return;
			}
			inFlight = false;
			showSuccess(draft, number);
		} catch (error) {
			if (closed) {
				return;
			}
			inFlight = false;
			submitButton.disabled = false;
			const refusal =
				error instanceof LocalError ? error : new LocalError(t("errorGeneric"), null, { offerDownloads: true });
			if (refusal.message !== "") {
				showFormError(refusal.message, refusal.offerDownloads);
			}
			if (tokenRequested && !(error instanceof LocalError && error.keepCaptcha)) {
				(await captchaReady)?.reset(); // a token is single-use: ask for a fresh one
			}
			(error instanceof LocalError && error.focusTarget ? error.focusTarget : submitButton).focus();
		} finally {
			submitButton.textContent = t("submit");
			panel.removeAttribute("aria-busy");
		}
	}

	// ---- Lifecycle ----------------------------------------------------------------------------------
	async function retake(): Promise<void> {
		if (inFlight || typeof onRetakeElement !== "function") {
			return;
		}
		root.hidden = true;
		let picked: InspectResult | undefined = null;
		try {
			picked = await onRetakeElement();
		} finally {
			if (!closed) {
				root.hidden = false;
				if (picked !== null && picked !== undefined) {
					target = picked === "page" ? null : picked;
					described = target ? describeElement(target, { sensitiveSelectors }) : null;
					refreshElement();
				}
				changeButton.focus();
			}
		}
	}

	/** The typed text, unless the report was sent or nothing was typed. */
	function unsentText(): UnsentText | null {
		const text = { description: description.value, email: email ? email.value : "" };
		return form.hidden || (text.description.trim() === "" && text.email.trim() === "") ? null : text;
	}

	function close(): void {
		if (closed) {
			return;
		}
		const kept = unsentText();
		closed = true;
		shots.drop();
		captchaReady.then((c) => c?.destroy()).catch(() => {});
		releaseFocus();
		root.remove();
		if (typeof onClose === "function") {
			onClose(kept);
		}
	}

	form.addEventListener("submit", submit);
	form.addEventListener("input", () => {
		if (!inFlight) {
			showFormError(""); // it was about the last attempt, which the visitor is now changing
		}
	});
	description.addEventListener("input", () => {
		refreshCounter();
		if (description.value.trim() !== "") {
			showFieldError(descriptionError, description, "");
		}
	});
	changeButton.addEventListener("click", retake);
	for (const button of [view.closeButton, view.cancelButton, view.doneButton]) {
		button.addEventListener("click", close);
	}
	const releaseFocus = trapFocus({ root, panel, isActive: () => !root.hidden && !closed, onEscape: close });

	if (unsent) {
		description.value = unsent.description;
		if (email) {
			email.value = unsent.email;
		}
	}
	refreshElement();
	refreshCounter();
	ui.appendChild(root);
	description.focus();

	return {
		close,
		focus() {
			if (!root.hidden && !panel.contains(activeElementOf(panel))) {
				(form.hidden ? successText : description).focus();
			}
		},
	};
}
