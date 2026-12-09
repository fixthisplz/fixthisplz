/* Report draft: builds the exact object that is shown, sent and downloaded, plus its export formats.
 * The context is @fixthisplz/schema's ReportContext v1; every bound comes from its limits, every rule from its masking.
 * Pure functions except readEnvironment()/download(). */

import {
	type ConsoleEntry,
	limits,
	type MaskingSettings,
	maskText,
	maskUrl,
	type NetworkEntry,
	type ReportCapture,
	type ReportContext,
	type ReportElement,
	type ReportMetadata,
	SCHEMA_VERSION,
	truncate,
} from "@fixthisplz/schema";
import type { Translate } from "./dom.js";
import { FIELD_TAGS } from "./sensitive.js";

export const DESCRIPTION_MAX = limits.descriptionLength;

/** What is shown, sent and downloaded. number is the server's report number, '' until it is known. */
export interface Draft {
	description: string;
	reporterEmail: string;
	context: ReportContext;
	screenshot: boolean;
	generatedAt: string;
	number: string;
}

/** What readEnvironment() reads from the browser. */
export interface Environment {
	href: string;
	title: string;
	locale: string;
	timezone: string;
	userAgent: string;
	viewport: string;
}

/** Inputs of buildDraft(). Every value is checked: anything unexpected is dropped or bounded. */
export interface DraftInput {
	description?: unknown;
	reporterEmail?: unknown;
	element?: unknown;
	diagnostics?: { console?: unknown; network?: unknown } | null;
	env?: Partial<Record<keyof Environment, unknown>> | null;
	/** Host strings from the `metadata` option. */
	metadata?: Readonly<Record<string, string>>;
	screenshot?: unknown;
	capture?: unknown;
	/** The site's masking rule (`config.masking`: the hub's setting, else the `masking` option). */
	masking: MaskingSettings;
}

/** Fields of an unknown value, when it is an object. */
type Loose = Readonly<Record<string, unknown>>;
const fieldsOf = (v: unknown): Loose | null => (v && typeof v === "object" ? (v as Loose) : null);

const scalar = (v: unknown): string =>
	typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
// PHP trim() strips only " \t\n\r\0\x0B", not Unicode spaces or BOM.
// biome-ignore lint/suspicious/noControlCharactersInRegex: PHP trim() strips \0 and \x0B too.
const PHP_TRIM = /^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g;
const phpTrim = (s: string): string => s.replace(PHP_TRIM, "");
// PHP is_numeric(): decimal or exponent notation, surrounding whitespace allowed, no hex.
const NUMERIC = /^[ \t\n\r\v\f]*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?[ \t\n\r\v\f]*$/;

/** A collected text, masked per the setting, bounded and trimmed like PHP. */
type Text = (v: unknown, max: number) => string;

function toInt(v: unknown): number {
	const n = typeof v === "string" && NUMERIC.test(v) ? Number(v) : v;
	const max = limits.coordinate;
	return typeof n === "number" && Number.isFinite(n) ? Math.trunc(Math.max(-max, Math.min(max, n))) : 0;
}

function buildElement(value: unknown, text: Text): ReportElement | null {
	const el = fieldsOf(value);
	if (!el) {
		return null;
	}
	const tag = text(el.tag, limits.tagLength);
	const isField = FIELD_TAGS.has(tag.toUpperCase());
	const rect = fieldsOf(el.rect) ?? {};
	return {
		selector: text(el.selector, limits.selectorLength),
		tag,
		role: text(el.role, limits.roleLength),
		name: text(el.name, limits.nameLength),
		text: isField ? "" : text(el.text, limits.textLength), // never a field value (spec 5.2)
		rect: { x: toInt(rect.x), y: toInt(rect.y), width: toInt(rect.width), height: toInt(rect.height) },
	};
}

const isLevel = (level: string): level is ConsoleEntry["level"] => level === "error" || level === "warn";

function buildConsole(entries: unknown, text: Text): ConsoleEntry[] {
	const out: ConsoleEntry[] = [];
	for (const entry of Array.isArray(entries) ? entries : []) {
		const e = fieldsOf(entry);
		const level = e ? scalar(e.level).toLowerCase() : "";
		if (e && isLevel(level)) {
			out.push({
				level,
				message: text(e.message, limits.consoleMessageLength),
				at: text(e.at, limits.timestampLength),
			});
		}
	}
	return out.slice(-limits.consoleEntries);
}

function buildStatus(v: unknown): number | null {
	const n = typeof v === "string" && /^\d{1,3}$/.test(v) ? Number(v) : v;
	return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 599 ? n : null;
}

function buildNetwork(entries: unknown, text: Text, masking: MaskingSettings): NetworkEntry[] {
	const out: NetworkEntry[] = [];
	for (const entry of Array.isArray(entries) ? entries : []) {
		const e = fieldsOf(entry);
		const status = e ? buildStatus(e.status) : null;
		if (!e || status === null) {
			continue;
		}
		out.push({
			method: scalar(e.method)
				.replace(/[^A-Za-z]/g, "")
				.toUpperCase()
				.slice(0, limits.methodLength),
			url: maskUrl(scalar(e.url), limits.networkUrlLength, masking),
			status,
			at: text(e.at, limits.timestampLength),
		});
	}
	return out.slice(-limits.networkEntries);
}

/** How the attached screenshot was made: only the two known methods, never without a screenshot. */
function buildCapture(capture: unknown, screenshot: unknown): ReportCapture | null {
	const c = fieldsOf(capture);
	const method = c?.method;
	const known = method === "tab" || method === "dom";
	return screenshot && known ? { method, masked: c?.masked === true } : null;
}

/** The host's metadata, each value cut to the schema limit (keys are checked by init()); null when empty. */
function buildMetadata(metadata: Readonly<Record<string, string>> | undefined): ReportMetadata | null {
	const entries = Object.entries(metadata || {});
	return entries.length > 0
		? Object.fromEntries(entries.map(([key, value]) => [key, truncate(value, limits.metadataValueLength)]))
		: null;
}

/** The reporter's own description is stored as written (bounded only); the context is masked per `masking`, and bounded. */
export function buildDraft({
	description,
	reporterEmail,
	element,
	diagnostics,
	env,
	metadata,
	screenshot,
	capture,
	masking,
}: DraftInput): Draft {
	const text: Text = (v, max) => phpTrim(maskText(scalar(v), max, masking));
	const e = env || {};
	const diag = diagnostics || {};
	const shotCapture = buildCapture(capture, screenshot);
	const hostMetadata = buildMetadata(metadata);
	return {
		description: truncate(scalar(description), DESCRIPTION_MAX),
		reporterEmail: truncate(phpTrim(scalar(reporterEmail)), limits.reporterEmailLength),
		context: {
			schema_version: SCHEMA_VERSION,
			widget_version: __WIDGET_VERSION__,
			url: maskUrl(scalar(e.href), limits.urlLength, masking),
			title: text(e.title, limits.titleLength),
			locale: text(e.locale, limits.localeLength),
			timezone: text(e.timezone, limits.timezoneLength),
			user_agent: text(e.userAgent, limits.userAgentLength),
			viewport: text(e.viewport, limits.viewportLength),
			element: buildElement(element, text),
			console: buildConsole(diag.console, text),
			network: buildNetwork(diag.network, text, masking),
			...(shotCapture ? { capture: shotCapture } : {}),
			...(hostMetadata ? { metadata: hostMetadata } : {}),
		},
		screenshot: Boolean(screenshot),
		generatedAt: new Date().toISOString(),
		number: "",
	};
}

/** The only function that reads the browser. */
export function readEnvironment(): Environment {
	let timezone = "";
	try {
		timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
	} catch {
		timezone = "";
	}
	return {
		href: window.location.href,
		title: document.title,
		locale: navigator.language || "",
		timezone,
		userAgent: navigator.userAgent,
		viewport: `${window.innerWidth}x${window.innerHeight}`,
	};
}

const inline = (v: unknown): string => `\`${String(v).replace(/`/g, "'")}\``;

function elementLines(draft: Draft, t: Translate, code: boolean): string[] {
	const el = draft.context.element;
	if (!el) {
		return [t("wholePage")];
	}
	const wrap = code ? inline : String;
	const lines = [`selector: ${wrap(el.selector)}`, `tag: ${wrap(el.tag)}`];
	if (el.role) lines.push(`role: ${wrap(el.role)}`);
	if (el.name) lines.push(`name: ${wrap(el.name)}`);
	if (el.text) lines.push(`text: ${wrap(el.text)}`);
	lines.push(`rect: ${el.rect.x},${el.rect.y} ${el.rect.width}x${el.rect.height}`);
	return lines;
}

function captureLabel(capture: ReportCapture, t: Translate): string {
	const method = t(capture.method === "tab" ? "captureTab" : "captureDom");
	return capture.masked ? `${method} (${t("captureMasked")})` : method;
}

const CONTEXT_LINES = ["url", "title", "locale", "timezone", "user_agent", "viewport", "widget_version"] as const;

function contextLines(draft: Draft, t: Translate, code: boolean): string[] {
	const c = draft.context;
	const wrap = code ? inline : String;
	const lines = CONTEXT_LINES.filter((k) => c[k] !== "").map((k) => `${k}: ${wrap(c[k])}`);
	for (const [key, value] of Object.entries(c.metadata || {})) {
		lines.push(`${key}: ${wrap(value)}`);
	}
	if (c.capture) {
		lines.push(`${t("screenshot")}: ${captureLabel(c.capture, t)}`);
	}
	return lines;
}

function diagnosticLines(draft: Draft, t: Translate, heading: (h: string) => string): string[] {
	const c = draft.context;
	const out: string[] = [];
	if (c.console.length > 0) {
		out.push("", heading(t("console")), ...c.console.map((e) => `- [${e.level}] ${e.at} ${e.message}`.trimEnd()));
	}
	if (c.network.length > 0) {
		out.push(
			"",
			heading(t("network")),
			...c.network.map((e) => `- ${e.method} ${e.url} -> ${e.status} ${e.at}`.trimEnd()),
		);
	}
	return out;
}

export function toMarkdown(draft: Draft, t: Translate): string {
	const title = draft.number ? `${t("reportTitle")} ${draft.number}` : t("reportTitle");
	const lines = [`# ${title}`, "", `## ${t("description")}`, "", draft.description];
	if (draft.reporterEmail) {
		lines.push("", `## ${t("contactEmail")}`, "", draft.reporterEmail);
	}
	lines.push("", `## ${t("selectedElement")}`, "", ...elementLines(draft, t, true).map((l) => `- ${l}`));
	lines.push("", `## ${t("technicalContext")}`, "", ...contextLines(draft, t, true).map((l) => `- ${l}`));
	lines.push(...diagnosticLines(draft, t, (h) => `### ${h}`));
	lines.push("", `_${t("generatedAt")} ${draft.generatedAt}_`, "");
	return lines.join("\n");
}

export function toText(draft: Draft, t: Translate): string {
	const title = draft.number ? `${t("reportTitle")} ${draft.number}` : t("reportTitle");
	const lines = [title, "", `${t("description")}:`, draft.description];
	if (draft.reporterEmail) {
		lines.push("", `${t("contactEmail")}: ${draft.reporterEmail}`);
	}
	lines.push("", `${t("selectedElement")}:`, ...elementLines(draft, t, false).map((l) => `  ${l}`));
	lines.push("", `${t("technicalContext")}:`, ...contextLines(draft, t, false).map((l) => `  ${l}`));
	lines.push(...diagnosticLines(draft, t, (h) => `${h}:`));
	lines.push("", `${t("generatedAt")} ${draft.generatedAt}`, "");
	return lines.join("\n");
}

export function toJson(draft: Draft): string {
	return JSON.stringify(draft, null, 2);
}

/** {prefix}-YYYYMMDD-HHmm.{ext}, local time. */
export function reportFileName(prefix: string, date: Date, ext: string): string {
	const p = (n: number): string => String(n).padStart(2, "0");
	const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
	return `${prefix}-${stamp}.${ext}`;
}

/** Blob + temporary link; the object URL is released after the click has been handled. */
export function download(filename: string, content: BlobPart, mime: string): void {
	const url = URL.createObjectURL(new Blob([content], { type: mime }));
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	link.style.display = "none";
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
