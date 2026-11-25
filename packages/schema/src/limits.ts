/* The size limits, in their own module so the masking rules can use them without importing the entry. */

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
	/** Names in a masking setting's `keys`. */
	maskedParams: 50,
	maskedParamLength: 64,
} as const;
