/* FixThisPlz.init() options (spec 6.1): the public types, their validation and defaults. Validation throws a
 * TypeError naming the option: a wrong option is a bug in the host page, better seen at once than at submit time. */

import {
	type BUTTON_ICONS,
	BUTTON_POSITIONS,
	DEFAULT_MASKED_PARAMS,
	DIALOG_THEMES,
	limits,
	type MaskingSettings,
	normalizeMaskedParam,
	type ReportContext,
} from "@fixthisplz/schema";
import type { Messages } from "./lib/i18n.js";

export const CAPTCHA_PROVIDERS = ["turnstile", "hcaptcha", "recaptcha_v2", "recaptcha_v3"] as const;
const EXPORT_FORMATS = ["md", "json", "txt"] as const;
const CREDENTIALS = ["omit", "same-origin", "include"] as const;

/** Where the floating button sits. */
export type ButtonPosition = (typeof BUTTON_POSITIONS)[number];
/** A built-in icon of the button. */
export type ButtonIcon = (typeof BUTTON_ICONS)[number];
/** The dialog's palette: `auto` follows the visitor's system. */
export type DialogTheme = (typeof DIALOG_THEMES)[number];
/** A supported captcha provider. */
export type CaptchaProvider = (typeof CAPTCHA_PROVIDERS)[number];
/** A download format offered in the dialog. */
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** The floating button. */
export interface ButtonOptions {
	/** Default `bottom-right`. */
	position?: ButtonPosition;
	/** Accessible name and tooltip. Default: the translated "Report a bug". */
	label?: string;
	/** A built-in icon's name, SVG markup (inserted as is: pass trusted markup only) or an image URL. Default: the
	 * FixThisPlz icon (`fixthisplz`). */
	icon?: ButtonIcon | (string & {});
}

/** The report dialog. */
export interface DialogOptions {
	/** Default: the translated "Bug report". */
	title?: string;
	instructions?: string;
	privacyText?: string;
	privacyUrl?: string;
	/** Ask for a contact e-mail. Default `false`. */
	askEmail?: boolean;
	/** Offer to attach a screenshot. Default `true`. */
	screenshot?: boolean;
	/** `tab`: real capture when the browser allows it, else reconstruction; `dom`: always reconstruction. Default `tab`. */
	captureMethod?: "tab" | "dom";
	/** Mask fields and sensitive areas on the screenshot. Default `false`. */
	maskCapture?: boolean;
	/** Download buttons. Default `['md', 'json', 'txt']`. */
	exportFormats?: ExportFormat[];
}

/** What the widget records from page load. */
export interface CollectOptions {
	/** Console errors and warnings. Default `true`. */
	console?: boolean;
	/** Failed requests. Default `true`. */
	network?: boolean;
}

/** Anti-bot check. The provider's script loads when the dialog opens. */
export interface CaptchaOptions {
	provider: CaptchaProvider;
	siteKey: string;
	/** Default: the provider's official script. */
	scriptUrl?: string;
}

/** Masking of what the widget collects (README "Masking"). */
export interface MaskingOptions {
	/** Words matched against URL query parameter names (a name that contains one is masked). Default: the suggested
	 * list, `token`, `key`, `secret`, `password`, `session`, `auth`, `code`, `email`. */
	keys?: string[];
}

/** What `onSubmit` receives. */
export interface Submission {
	description: string;
	context: ReportContext;
	reporterEmail?: string;
	/** JPEG of at most 5 MiB. */
	screenshot?: Blob;
	captchaToken?: string;
}

/** What `onSubmit` returns: the number shown to the reporter, for example `#42` (may be empty). */
export interface SubmitResult {
	number: string;
}

interface CommonOptions {
	/** BCP 47 tag. Default: `<html lang>`, then `navigator.language`. English and French ship; others get English. */
	locale?: string;
	/** Overrides any label, in every language. */
	messages?: Messages;
	/** `false`: no button; call `FixThisPlz.open()` from your own. */
	button?: ButtonOptions | false;
	/** The dialog's palette. Default `auto`: it follows `prefers-color-scheme`. */
	theme?: DialogTheme;
	dialog?: DialogOptions;
	collect?: CollectOptions;
	/** CSS selectors masked and never described, in addition to fields and `[data-ftp-mask]`. */
	sensitiveSelectors?: string[];
	captcha?: CaptchaOptions;
	/** Host strings sent as `context.metadata`: at most 20 keys of 1 to 64 characters; values over 500 are cut. */
	metadata?: Record<string, string>;
	/** The masking rule; `false`: nothing is masked. Default: enabled with the suggested words. A hub's setting, read
	 * from `settingsUrl`, wins over it. */
	masking?: false | MaskingOptions;
	/** A hub's widget settings URL (its snippet gives it), read once at page load: the hub's masking setting wins over
	 * `masking`; its appearance and display fill in what these options leave unset (README "Hub settings"). */
	settingsUrl?: string;
}

/** Send reports to an endpoint that speaks the submission protocol v1. */
export interface EndpointOptions extends CommonOptions {
	endpoint: string;
	onSubmit?: never;
	headers?: Record<string, string>;
	/** Default `same-origin`. */
	credentials?: RequestCredentials;
}

/** Receive reports in your own callback. */
export interface CallbackOptions extends CommonOptions {
	/** Throwing shows the generic error; the reporter keeps the text. */
	onSubmit: (submission: Submission) => SubmitResult | Promise<SubmitResult>;
	endpoint?: never;
	headers?: never;
	credentials?: never;
}

/** Options of `FixThisPlz.init()`: exactly one of `endpoint` or `onSubmit`. */
export type FixThisPlzOptions = EndpointOptions | CallbackOptions;

/** Where reports go. */
export type SubmitTarget =
	| { /** Absolute. */ endpoint: string; headers: Record<string, string>; credentials: RequestCredentials }
	| { onSubmit: CallbackOptions["onSubmit"] };

/** The validated options with their defaults. */
export interface WidgetConfig {
	submit: SubmitTarget;
	locale: string | undefined;
	messages: Messages;
	button: ButtonOptions | false;
	/** Undefined when the page left it unset: the hub may fill it in, else `auto`. */
	theme: DialogTheme | undefined;
	dialog: Required<Pick<DialogOptions, "askEmail" | "screenshot" | "captureMethod" | "maskCapture" | "exportFormats">> &
		Pick<DialogOptions, "title" | "instructions" | "privacyText" | "privacyUrl">;
	collect: Required<CollectOptions>;
	sensitiveSelectors: string[];
	captcha: CaptchaOptions | undefined;
	metadata: Record<string, string> | undefined;
	/** The masking rule: the hub's setting once read from `settingsUrl` (it wins), else the `masking` option. */
	masking: MaskingSettings;
	/** Absolute. */
	settingsUrl: string | undefined;
}

type Loose = Record<string, unknown>;

function fail(message: string): never {
	throw new TypeError(`FixThisPlz.init(): ${message}`);
}

const isObject = (value: unknown): value is Loose =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** An object with only the allowed keys; `{}` when undefined. */
function record(value: unknown, name: string, allowed: readonly string[]): Loose {
	if (value === undefined) return {};
	if (!isObject(value)) fail(`\`${name}\` must be an object.`);
	for (const key of Object.keys(value)) {
		if (!allowed.includes(key)) fail(`unknown option \`${name}.${key}\`.`);
	}
	return value;
}

function check<T>(value: unknown, name: string, test: (v: unknown) => boolean, expected: string): T | undefined {
	if (value !== undefined && !test(value)) fail(`\`${name}\` must be ${expected}.`);
	return value as T | undefined;
}

const string = (value: unknown, name: string): string | undefined =>
	check(value, name, (v) => typeof v === "string", "a string");
const boolean = (value: unknown, name: string): boolean | undefined =>
	check(value, name, (v) => typeof v === "boolean", "a boolean");
const oneOf = <T extends string>(value: unknown, name: string, list: readonly T[]): T | undefined =>
	check(value, name, (v) => list.includes(v as T), `one of ${list.map((v) => `'${v}'`).join(", ")}`);
const stringMap = (value: unknown, name: string): Record<string, string> | undefined =>
	check(
		value,
		name,
		(v) => isObject(v) && Object.values(v).every((s) => typeof s === "string"),
		"an object of strings",
	);

function metadataOf(value: unknown): Record<string, string> | undefined {
	const metadata = stringMap(value, "metadata");
	if (!metadata) return undefined;
	const keys = Object.keys(metadata);
	if (keys.length > limits.metadataKeys) fail(`\`metadata\` has more than ${limits.metadataKeys} keys.`);
	for (const key of keys) {
		const length = Array.from(key).length;
		if (length < 1 || length > limits.metadataKeyLength) {
			fail(`\`metadata\` keys must have 1 to ${limits.metadataKeyLength} characters.`);
		}
	}
	return { ...metadata };
}

function maskingOf(value: unknown): MaskingSettings {
	if (value === false) return { enabled: false, keys: [] };
	const masking = record(value, "masking", ["keys"]);
	if (masking.keys === undefined) return { enabled: true, keys: [...DEFAULT_MASKED_PARAMS] };
	const names = Array.isArray(masking.keys)
		? masking.keys.map((key) => (typeof key === "string" ? normalizeMaskedParam(key) : null))
		: [null];
	if (names.some((name) => name === null)) fail("`masking.keys` must be an array of parameter names.");
	const keys = [...new Set(names as string[])];
	if (keys.length > limits.maskedParams) fail(`\`masking.keys\` has more than ${limits.maskedParams} names.`);
	return { enabled: true, keys };
}

/** A URL made absolute once against baseUrl. */
function absolute(value: string, baseUrl: string, name: string): string {
	try {
		return new URL(value, baseUrl).href;
	} catch {
		fail(`\`${name}\` must be a valid URL.`);
	}
}

function settingsUrlOf(value: unknown, baseUrl: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string" || value.trim() === "") fail("`settingsUrl` must be a valid URL.");
	return absolute(value, baseUrl, "settingsUrl");
}

function buttonOf(value: unknown): ButtonOptions | false {
	if (value === false) return false;
	const button = record(value, "button", ["position", "label", "icon"]);
	return {
		position: oneOf(button.position, "button.position", BUTTON_POSITIONS),
		label: string(button.label, "button.label"),
		icon: string(button.icon, "button.icon"),
	};
}

function dialogOf(value: unknown): WidgetConfig["dialog"] {
	const keys = ["title", "instructions", "privacyText", "privacyUrl"] as const;
	const flags = ["askEmail", "screenshot", "maskCapture"] as const;
	const dialog = record(value, "dialog", [...keys, ...flags, "captureMethod", "exportFormats"]);
	const formats = check<ExportFormat[]>(
		dialog.exportFormats,
		"dialog.exportFormats",
		(v) => Array.isArray(v) && v.every((f) => EXPORT_FORMATS.includes(f)),
		"an array of 'md', 'json', 'txt'",
	);
	for (const key of keys) string(dialog[key], `dialog.${key}`);
	for (const key of flags) boolean(dialog[key], `dialog.${key}`);
	return {
		title: dialog.title as string | undefined,
		instructions: dialog.instructions as string | undefined,
		privacyText: dialog.privacyText as string | undefined,
		privacyUrl: dialog.privacyUrl as string | undefined,
		askEmail: dialog.askEmail === true,
		screenshot: dialog.screenshot !== false,
		captureMethod: oneOf(dialog.captureMethod, "dialog.captureMethod", ["tab", "dom"] as const) ?? "tab",
		maskCapture: dialog.maskCapture === true,
		exportFormats: formats ? [...formats] : [...EXPORT_FORMATS],
	};
}

function captchaOf(value: unknown): CaptchaOptions | undefined {
	if (value === undefined) return undefined;
	const captcha = record(value, "captcha", ["provider", "siteKey", "scriptUrl"]);
	const provider = oneOf(captcha.provider, "captcha.provider", CAPTCHA_PROVIDERS);
	const siteKey = string(captcha.siteKey, "captcha.siteKey");
	if (!provider || !siteKey) fail("`captcha` needs a `provider` and a `siteKey`.");
	return { provider, siteKey, scriptUrl: string(captcha.scriptUrl, "captcha.scriptUrl") };
}

function submitOf(options: Loose, baseUrl: string): SubmitTarget {
	const { endpoint, onSubmit } = options;
	if ((endpoint === undefined) === (onSubmit === undefined)) fail("pass exactly one of `endpoint` or `onSubmit`.");
	if (onSubmit !== undefined) {
		if (typeof onSubmit !== "function") fail("`onSubmit` must be a function.");
		if (options.headers !== undefined || options.credentials !== undefined) {
			fail("`headers` and `credentials` only apply with `endpoint`.");
		}
		return { onSubmit: onSubmit as CallbackOptions["onSubmit"] };
	}
	if (typeof endpoint !== "string" || endpoint.trim() === "") fail("`endpoint` must be a non-empty string.");
	const url = absolute(endpoint, baseUrl, "endpoint"); // once: sending and the network-capture skip use this same URL
	const headers = { ...stringMap(options.headers, "headers") };
	if (Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
		fail("`headers` must not set Content-Type: the browser sets it, with the multipart boundary.");
	}
	return {
		endpoint: url,
		headers,
		credentials: oneOf(options.credentials, "credentials", CREDENTIALS) ?? "same-origin",
	};
}

/**
 * Validates init() options and fills the defaults. Throws a TypeError naming the wrong option.
 * @param baseUrl What a relative `endpoint` or `settingsUrl` is resolved against: the page's `document.baseURI`, as fetch would.
 */
export function resolveOptions(input: unknown, baseUrl: string): WidgetConfig {
	const options = record(input ?? fail("options are required."), "options", [
		"endpoint",
		"onSubmit",
		"headers",
		"credentials",
		"locale",
		"messages",
		"button",
		"theme",
		"dialog",
		"collect",
		"sensitiveSelectors",
		"captcha",
		"metadata",
		"masking",
		"settingsUrl",
	]);
	const collect = record(options.collect, "collect", ["console", "network"]);
	return {
		submit: submitOf(options, baseUrl),
		locale: string(options.locale, "locale"),
		messages: { ...stringMap(options.messages, "messages") },
		button: buttonOf(options.button),
		theme: oneOf(options.theme, "theme", DIALOG_THEMES),
		dialog: dialogOf(options.dialog),
		collect: {
			console: boolean(collect.console, "collect.console") ?? true,
			network: boolean(collect.network, "collect.network") ?? true,
		},
		sensitiveSelectors: [
			...(check<string[]>(
				options.sensitiveSelectors,
				"sensitiveSelectors",
				(v) => Array.isArray(v) && v.every((s) => typeof s === "string"),
				"an array of strings",
			) ?? []),
		],
		captcha: captchaOf(options.captcha),
		metadata: metadataOf(options.metadata),
		masking: maskingOf(options.masking),
		settingsUrl: settingsUrlOf(options.settingsUrl, baseUrl),
	};
}
