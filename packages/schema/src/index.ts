export type {
	ConsoleEntry,
	ElementRect,
	NetworkEntry,
	ReportCapture,
	ReportContext,
	ReportElement,
	ReportMetadata,
	SubmissionError,
	SubmissionFields,
	SubmissionSuccess,
} from "./report.generated.js";

/** Version of the report context format (`context.schema_version`). */
export const SCHEMA_VERSION = 1;

/**
 * Size limits of a report. String lengths count characters (code points), as JSON Schema `maxLength` does;
 * `*Bytes` limits count bytes. Tests keep each value equal to report.schema.json.
 */
export const limits = {
	descriptionLength: 5000,
	reporterEmailLength: 254,
	/** Raw JSON of the `context` field. */
	contextBytes: 65536,
	screenshotBytes: 5242880,
	/** Width × height of the screenshot: decompression-bomb guard for backends. */
	screenshotPixels: 40000000,
	urlLength: 2048,
	titleLength: 255,
	localeLength: 16,
	timezoneLength: 64,
	userAgentLength: 512,
	viewportLength: 32,
	widgetVersionLength: 32,
	selectorLength: 512,
	tagLength: 32,
	roleLength: 64,
	nameLength: 200,
	textLength: 300,
	/** Absolute bound of each `element.rect` value. */
	coordinate: 1000000,
	consoleEntries: 20,
	consoleMessageLength: 500,
	networkEntries: 20,
	networkUrlLength: 512,
	methodLength: 10,
	/** `at` of console and network entries. */
	timestampLength: 32,
	metadataKeys: 20,
	metadataKeyLength: 64,
	metadataValueLength: 500,
} as const;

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
