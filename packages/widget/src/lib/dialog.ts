/* Report dialog (spec 5, steps 3-5): accessible modal, exact technical context, optional screenshot,
 * anti-bot widget, guarded submit, confirmation and downloads. Every label comes from t(). */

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

export interface OpenDialogOptions {
	config: WidgetConfig;
	t: Translate;
	/** The widget's shadow root, where the dialog goes. */
	ui: ShadowRoot;
	diagnostics: Diagnostics;
	element: Element | null;
	onRetakeElement?: () => Promise<InspectResult>;
	onClose?: () => void;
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
	element,
	onRetakeElement,
	onClose,
}: OpenDialogOptions): ReportDialog {
	const dlg = config.dialog;
	const { sensitiveSelectors } = config;

	const env = readEnvironment();
	const diagnostics = snapshotDiagnostics(liveDiagnostics);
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
	const shots = createShotController({ view, t, ui, capture, isClosed: () => closed, onChange: refreshElement });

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

	function showFormError(message: string): void {
		formError.textContent = message;
		formError.hidden = message === "";
		if (message === "") {
			errorDownloads.hidden = true;
		} else {
			fillDownloads(errorDownloads, currentDraft()); // never lose the report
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
			const message = error instanceof LocalError ? error.message : t("errorGeneric");
			if (message !== "") {
				showFormError(message);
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
					described = picked === "page" ? null : describeElement(picked, { sensitiveSelectors });
					refreshElement();
				}
				changeButton.focus();
			}
		}
	}

	function close(): void {
		if (closed) {
			return;
		}
		closed = true;
		shots.drop();
		captchaReady.then((c) => c?.destroy()).catch(() => {});
		releaseFocus();
		root.remove();
		if (typeof onClose === "function") {
			onClose();
		}
	}

	form.addEventListener("submit", submit);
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
