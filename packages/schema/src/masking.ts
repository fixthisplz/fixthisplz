/* The masking rules, shared by the widget (before sending) and by servers (again on reception): one place, imported
 * by both. They started as the widget's port of the WordPress plugin's Redactor.php (same patterns, same order, same
 * bounds); unlike the plugin (until its next version), a URL keeps the values of the query parameters that are not
 * listed in the site's setting. Lengths are counted in code points, like PHP mb_*. Every function fails closed. */

import { limits } from "./limits.js";
import type { MaskingSettings, ReportContext, WidgetSettings } from "./report.generated.js";

/** The suggested words: a query parameter whose name contains one of them is masked. */
export const DEFAULT_MASKED_PARAMS: readonly string[] = [
	"token",
	"key",
	"secret",
	"password",
	"session",
	"auth",
	"code",
	"email",
];

/** What applies when nothing else is known: masking on, with the suggested words. */
export const DEFAULT_MASKING: MaskingSettings = { enabled: true, keys: [...DEFAULT_MASKED_PARAMS] };

const VALUE_MASK = "…";
// PCRE \s / \S are ASCII-only without /u; spelled out so JS Unicode spaces behave the same.
const WS = "\\t\\n\\v\\f\\r ";
const STEPS: ReadonlyArray<readonly [RegExp, string]> = [
	[/* @__PURE__ */ new RegExp(`\\bBearer[${WS}]+[^${WS}]+`, "gi"), "Bearer [token]"],
	[/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*/g, "[token]"],
	// Every repetition bounded on purpose (see Redactor.php). PHP \w under /u (UCP) is letters, numbers, "_",
	// combining marks (Mn, Mc) and connector punctuation (Pc): same set here. Node's Unicode tables can be newer
	// than PCRE's, so JS may mask very slightly more than PHP (safe direction).
	[
		/[\p{L}\p{N}\p{Mn}\p{Mc}\p{Pc}.+%-]{1,64}@[\p{L}\p{N}\p{Mn}\p{Mc}\p{Pc}-]{1,63}(?:\.[\p{L}\p{N}\p{Mn}\p{Mc}\p{Pc}-]{1,63}){1,20}/gu,
		"[email]",
	],
	[/[A-Za-z0-9_-]{32,}/g, "[token]"],
];
/** An absolute URL inside a free text. */
const EMBEDDED_URL = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what this strips.
const CONTROL_AND_SPACE = /[\x00-\x20\x7f]+/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: a decoded value keeps these encoded.
const VALUE_RESERVED = /[\x00-\x20\x7f%&#]/g;
/** A decoded name keeps these encoded (controls and spaces are already dropped). */
const NAME_RESERVED = /[%&=#]/g;
/** A decoded path keeps these encoded: a decoded "?" or "#" would start a query or a fragment. */
const PATH_RESERVED = /[%?#]/g;
// A lone surrogate is the JS equivalent of invalid UTF-8; replaced by "?" exactly like PHP's mb_scrub.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const ESCAPES = /(?:%[0-9A-Fa-f]{2})+/g;

function scrub(s: unknown): string {
	return String(s ?? "").replace(LONE_SURROGATE, "?");
}

/** First max code points of s (never splits a surrogate pair). */
export function truncate(s: string, max: number): string {
	return Array.from(s).slice(0, Math.max(0, max)).join("");
}

/**
 * A parameter name as a setting stores it: trimmed and lowercased. Null when it is empty, longer than
 * `limits.maskedParamLength`, or holds whitespace or one of `& = # ?` (it could never match a name).
 */
export function normalizeMaskedParam(name: string): string | null {
	const normalized = name.trim().toLowerCase();
	const length = Array.from(normalized).length;
	return length === 0 || length > limits.maskedParamLength || /[\s&=#?]/.test(normalized) ? null : normalized;
}

const STRICT_UTF8 = /* @__PURE__ */ new TextDecoder("utf-8", { fatal: true });
const LENIENT_UTF8 = /* @__PURE__ */ new TextDecoder("utf-8", { fatal: false });

/** A run of escapes decoded, the characters of `reserved` encoded back (before invalid bytes become "?"). */
function decodeRun(run: string, reserved?: RegExp): string {
	// run always matches: it is a match of ESCAPES.
	const bytes = Uint8Array.from(run.match(/%([0-9A-Fa-f]{2})/g) ?? [], (h) => parseInt(h.slice(1), 16));
	const keep = (decoded: string) => (reserved ? encodeReserved(decoded, reserved) : decoded);
	try {
		return keep(STRICT_UTF8.decode(bytes));
	} catch {
		// Invalid bytes become "?" like rawurldecode + mb_scrub on the PHP side.
		return keep(LENIENT_UTF8.decode(bytes)).replace(/�/g, "?");
	}
}

/** Percent-decodes, then drops control characters and whitespace again (a decoded %00 or %20 must not survive). */
function decode(part: string, reserved?: RegExp): string {
	return part.replace(ESCAPES, (run) => decodeRun(run, reserved)).replace(CONTROL_AND_SPACE, "");
}

/**
 * Whether a query parameter is sensitive: its name, decoded as it is written out, lowercased, contains one of the
 * words. Matching by "contains" catches access_token, api_key or X-Auth-Token; it also catches author or zipcode (safe
 * direction): remove the word from the list to keep those readable.
 */
export function isMaskedParam(name: string, keys: readonly string[]): boolean {
	const decoded = decode(name).toLowerCase();
	return keys.some((key) => decoded.includes(key.toLowerCase()));
}

/** Encodes back what would change how a decoded part reads (always "%", so decoding it again gives the same part). */
function encodeReserved(part: string, reserved: RegExp): string {
	return part.replace(reserved, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

/** How deep values nested in values (a return URL holding a return URL…) are looked into; deeper ones are masked. */
const MAX_NESTING = 4;

/** `name=value` pairs joined by "&", the values of the listed names masked and the others looked into. */
function maskPairs(pairs: string, keys: readonly string[], depth: number): string {
	return (
		pairs
			.split("&")
			.map((pair) => {
				const equals = pair.indexOf("=");
				const rawName = equals === -1 ? pair : pair.slice(0, equals);
				const name = encodeReserved(decode(rawName), NAME_RESERVED);
				if (isMaskedParam(name, keys)) {
					return `${name}=${VALUE_MASK}`;
				}
				return equals === -1 ? name : `${name}=${maskValue(pair.slice(equals + 1), keys, depth)}`;
			})
			// After decoding, so that a pair made only of dropped characters (%00) goes as well.
			.filter((pair) => pair !== "")
			.join("&")
	);
}

/**
 * A readable value, percent-decoded. A value that holds pairs of its own (a return URL with its query or fragment, or
 * a bare query, as in next=, return_to=, redirect_uri= or state=) has them masked the same way, so a token cannot ride
 * along in it; what would change how the outer URL reads (and spaces) stays encoded.
 */
function maskValue(raw: string, keys: readonly string[], depth: number): string {
	const value = raw.replace(ESCAPES, (run) => decodeRun(run));
	if (!value.includes("=")) {
		return encodeReserved(value, VALUE_RESERVED);
	}
	if (depth >= MAX_NESTING) {
		return VALUE_MASK;
	}
	const hash = value.indexOf("#");
	const body = hash === -1 ? value : value.slice(0, hash);
	const query = body.indexOf("?");
	// What comes before a "?" is a URL or a path only if it holds no "=" (else the "?" is part of a pair's value).
	const head = query === -1 || body.slice(0, query).includes("=") ? "" : body.slice(0, query + 1);
	const pairs = body.slice(head.length);
	const after = hash === -1 ? "" : value.slice(hash + 1);
	const fragment = hash === -1 ? "" : `#${after.includes("=") ? maskPairs(after, keys, depth + 1) : after}`;
	return encodeReserved(`${head}${maskPairs(pairs, keys, depth + 1)}${fragment}`, VALUE_RESERVED);
}

/** Scheme, host (without credentials), path and query of `scheme://…`; null otherwise. The fragment is dropped. */
function splitUrl(url: string): { scheme: string; host: string; path: string; query: string } | null {
	const match = URL_PATTERN.exec(url);
	if (!match) {
		return null;
	}
	// The first three groups always take part in a match; only the query is optional.
	const [, scheme = "", authority = "", path = "", query = ""] = match;
	return { scheme, host: authority.slice(authority.lastIndexOf("@") + 1), path, query };
}

/** A URL put back together: scheme lowercased, path decoded, query masked. */
function joinUrl(scheme: string, host: string, path: string, query: string, keys: readonly string[]): string {
	const pairs = maskPairs(query, keys, 0);
	return `${scheme.toLowerCase()}://${host}${decode(path, PATH_RESERVED)}${pairs ? `?${pairs}` : ""}`;
}

/** An absolute URL found in a free text, rewritten like maskUrl() (its host kept as written). */
function maskEmbedded(url: string, keys: readonly string[]): string {
	// EMBEDDED_URL only matches scheme://…, which always splits.
	const parts = splitUrl(url.replace(CONTROL_AND_SPACE, ""));
	return parts ? joinUrl(parts.scheme, parts.host, parts.path, parts.query, keys) : "";
}

function applyPatterns(text: string): string {
	let out = text;
	for (const [pattern, replacement] of STEPS) {
		out = out.replace(pattern, replacement);
	}
	return out;
}

/**
 * A free text, masked then truncated (a token can never be cut into a visible fragment). Enabled: each embedded
 * absolute URL is rewritten like maskUrl() (credentials and fragment dropped, listed values "…", nested ones too),
 * then Bearer tokens, JWTs, e-mail addresses and runs of 32 or more token characters are masked. Disabled: only lone
 * surrogates are replaced. Fails closed ('' on error).
 */
export function maskText(value: unknown, max: number, masking: MaskingSettings): string {
	try {
		const out = scrub(value);
		if (!masking.enabled) {
			return truncate(out, max);
		}
		return truncate(applyPatterns(out.replace(EMBEDDED_URL, (url) => maskEmbedded(url, masking.keys))), max);
	} catch {
		return "";
	}
}

/** parse_url rules: [host]:port or host:port; empty port is dropped; non-numeric or > 65535 rejects. Returns null if rejected. */
function splitHostPort(hostPort: string): string | null {
	const close = hostPort.startsWith("[") ? hostPort.indexOf("]") : -1;
	const colon = hostPort.indexOf(":", close === -1 ? 0 : close);
	if (colon === -1) {
		return hostPort;
	}
	const host = hostPort.slice(0, colon);
	const port = hostPort.slice(colon + 1);
	if (host === "" || !/^\d*$/.test(port) || Number(port) > 65535) {
		return null;
	}
	return port === "" ? host : `${host}:${port}`;
}

const URL_PATTERN = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/;

/**
 * A URL, masked then truncated. Enabled: scheme and host required (else ''); credentials and fragment dropped; path
 * and parameter names decoded; the values of the listed parameters become "…", the others are decoded and kept, and
 * looked into when they hold pairs of their own (a return URL); then the text patterns of maskText(). Disabled: the
 * URL as given, without control characters. Fails closed ('' on error).
 */
export function maskUrl(value: unknown, max: number, masking: MaskingSettings): string {
	try {
		const cleaned = scrub(value).replace(CONTROL_AND_SPACE, "");
		if (!masking.enabled) {
			return truncate(cleaned, max);
		}
		const parts = splitUrl(cleaned);
		const host = parts && parts.host !== "" ? splitHostPort(parts.host) : null;
		if (!parts || host === null) {
			return "";
		}
		return truncate(applyPatterns(joinUrl(parts.scheme, host, parts.path, parts.query, masking.keys)), max);
	} catch {
		return "";
	}
}

/**
 * A report context with the rules applied again to every field the widget masks (the page URL, the page facts, the
 * element description, the console and network entries), each bounded by its `limits` entry. metadata (host strings)
 * and capture are left alone. Idempotent: a context the widget masked with the same setting comes back unchanged.
 * Disabled: the context itself.
 */
export function maskContext(context: ReportContext, masking: MaskingSettings): ReportContext {
	if (!masking.enabled) {
		return context;
	}
	const text = (v: string, max: number) => maskText(v, max, masking);
	const { element } = context;
	return {
		...context,
		url: maskUrl(context.url, limits.urlLength, masking),
		title: text(context.title, limits.titleLength),
		locale: text(context.locale, limits.localeLength),
		timezone: text(context.timezone, limits.timezoneLength),
		user_agent: text(context.user_agent, limits.userAgentLength),
		viewport: text(context.viewport, limits.viewportLength),
		element: element && {
			...element,
			selector: text(element.selector, limits.selectorLength),
			tag: text(element.tag, limits.tagLength),
			role: text(element.role, limits.roleLength),
			name: text(element.name, limits.nameLength),
			text: text(element.text, limits.textLength),
		},
		console: context.console.map((entry) => ({
			...entry,
			message: text(entry.message, limits.consoleMessageLength),
			at: text(entry.at, limits.timestampLength),
		})),
		network: context.network.map((entry) => ({
			...entry,
			url: maskUrl(entry.url, limits.networkUrlLength, masking),
			at: text(entry.at, limits.timestampLength),
		})),
	};
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A widget settings answer (`WidgetSettings`) after a shape and bounds check, its words normalized; null when it is
 * not one. Unknown keys are ignored.
 */
export function parseWidgetSettings(value: unknown): WidgetSettings | null {
	const masking = isRecord(value) ? value.masking : undefined;
	if (!isRecord(masking) || typeof masking.enabled !== "boolean" || !Array.isArray(masking.keys)) {
		return null;
	}
	if (masking.keys.length > limits.maskedParams) {
		return null;
	}
	const keys: string[] = [];
	for (const key of masking.keys) {
		const normalized = typeof key === "string" ? normalizeMaskedParam(key) : null;
		if (normalized === null) {
			return null;
		}
		keys.push(normalized);
	}
	return { masking: { enabled: masking.enabled, keys } };
}
