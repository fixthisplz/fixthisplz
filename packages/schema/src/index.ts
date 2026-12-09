export type {
	AppearanceSettings,
	ConsoleEntry,
	DisplaySettings,
	ElementRect,
	MaskingSettings,
	NetworkEntry,
	ReportCapture,
	ReportContext,
	ReportElement,
	ReportMetadata,
	SubmissionError,
	SubmissionFields,
	SubmissionSuccess,
	WidgetSettings,
} from "./report.generated.js";

/** Version of the report context format (`context.schema_version`). */
export const SCHEMA_VERSION = 1;

export { limits } from "./limits.js";
export * from "./masking.js";
export * from "./widget-settings.js";

/** Error codes of the submission protocol v1, with the HTTP status that carries each. */
export const errorCodes = {
	notAllowed: { code: "fixthisplz_not_allowed", status: 403 },
	captchaFailed: { code: "fixthisplz_captcha_failed", status: 403 },
	disabled: { code: "fixthisplz_disabled", status: 404 },
	tooLarge: { code: "fixthisplz_too_large", status: 413 },
	invalid: { code: "fixthisplz_invalid", status: 422 },
	invalidContext: { code: "fixthisplz_invalid_context", status: 422 },
	badType: { code: "fixthisplz_bad_type", status: 422 },
	uploadFailed: { code: "fixthisplz_upload_failed", status: 422 },
	rateLimited: { code: "fixthisplz_rate_limited", status: 429 },
	storeFailed: { code: "fixthisplz_store_failed", status: 500 },
	saveFailed: { code: "fixthisplz_save_failed", status: 500 },
	captchaUnavailable: { code: "fixthisplz_captcha_unavailable", status: 503 },
} as const;

/** One of the protocol v1 error codes. */
export type ErrorCode = (typeof errorCodes)[keyof typeof errorCodes]["code"];
