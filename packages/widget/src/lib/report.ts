/* Report draft: builds the exact object that is shown, sent and downloaded, plus its export formats.
 * Bounds mirror includes/Context_Validator.php (spec 5.1). Pure functions except readEnvironment()/download().
 * The context shape is the plugin's (plugin_version, wp_page), not yet @fixthisplz/schema's ReportContext. */

import type { ElementRect } from "./element.js";
import { redactText, redactUrl, truncate } from "./redact.js";
import { FIELD_TAGS } from "./sensitive.js";

export const DESCRIPTION_MAX = 5000;
const EMAIL_MAX = 254;
const MAX_ENTRIES = 20;
const COORD_LIMIT = 1000000;

export interface DraftElement {
	selector: string;
	tag: string;
	role: string;
	name: string;
	text: string;
	rect: ElementRect;
}

export interface DraftConsoleEntry {
	level: string;
	message: string;
	at: string;
}

export interface DraftNetworkEntry {
	method: string;
	url: string;
	status: number;
	at: string;
}

export interface DraftCapture {
	method: "tab" | "dom";
	masked: boolean;
}

/** The report context sent as JSON (plugin 1.2.0 shape). */
export interface DraftContext {
	url: string;
	title: string;
	locale: string;
	timezone: string;
	user_agent: string;
	viewport: string;
	plugin_version: string;
	wp_page: string;
	element: DraftElement | null;
	console: DraftConsoleEntry[];
	network: DraftNetworkEntry[];
	capture?: DraftCapture;
}

/** What is shown, sent and downloaded. number is the server's report number, '' until it is known. */
export interface Draft {
	description: string;
	reporterEmail: string;
	context: DraftContext;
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
	config?: { version?: unknown; wpPage?: unknown } | null;
	screenshot?: unknown;
	capture?: unknown;
}

/** Export labels by key; a missing or empty label falls back to English. */
export type ExportLabels = Readonly<Record<string, unknown>>;

/** Fields of an unknown value, when it is an object. */
type Loose = Readonly<Record<string, unknown>>;
const fieldsOf = (v: unknown): Loose | null => (v && typeof v === "object" ? (v as Loose) : null);

// Last-resort English headings; real ones come from config.i18n (same key names).
const FALLBACK_LABELS = {
	reportTitle: "Bug report",
	description: "Description",
	email: "Contact e-mail",
	selectedElement: "Selected element",
	wholePage: "Whole page",
	technicalContext: "Technical details",
	console: "Console",
	network: "Failed requests",
	generatedAt: "Generated at",
	screenshot: "Screenshot",
	captureTab: "Real capture",
	captureDom: "Page reconstruction",
	captureMasked: "masked",
};
type LabelKey = keyof typeof FALLBACK_LABELS;

const scalar = (v: unknown): string =>
	typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
// PHP trim() strips only " \t\n\r\0\x0B", not Unicode spaces or BOM.
// biome-ignore lint/suspicious/noControlCharactersInRegex: PHP trim() strips \0 and \x0B too.
const PHP_TRIM = /^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g;
const phpTrim = (s: string): string => s.replace(PHP_TRIM, "");
// PHP is_numeric(): decimal or exponent notation, surrounding whitespace allowed, no hex.
const NUMERIC = /^[ \t\n\r\v\f]*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?[ \t\n\r\v\f]*$/;
const text = (v: unknown, max: number): string => phpTrim(redactText(scalar(v), max));

function toInt(v: unknown): number {
	const n = typeof v === "string" && NUMERIC.test(v) ? Number(v) : v;
	return typeof n === "number" && Number.isFinite(n) ? Math.trunc(Math.max(-COORD_LIMIT, Math.min(COORD_LIMIT, n))) : 0;
}

function buildElement(value: unknown): DraftElement | null {
	const el = fieldsOf(value);
	if (!el) {
		return null;
	}
	const tag = text(el.tag, 32);
	const isField = FIELD_TAGS.has(tag.toUpperCase());
	const rect = fieldsOf(el.rect) ?? {};
	return {
		selector: text(el.selector, 512),
		tag,
		role: text(el.role, 64),
		name: text(el.name, 200),
		text: isField ? "" : text(el.text, 300), // never a field value (spec 5.2)
		rect: { x: toInt(rect.x), y: toInt(rect.y), width: toInt(rect.width), height: toInt(rect.height) },
	};
}

function buildConsole(entries: unknown): DraftConsoleEntry[] {
	return (Array.isArray(entries) ? entries : [])
		.map(fieldsOf)
		.filter((e): e is Loose => e !== null && ["error", "warn"].includes(scalar(e.level).toLowerCase()))
		.map((e) => ({ level: scalar(e.level).toLowerCase(), message: text(e.message, 500), at: text(e.at, 32) }))
		.slice(-MAX_ENTRIES);
}

function buildStatus(v: unknown): number | null {
	const n = typeof v === "string" && /^\d{1,3}$/.test(v) ? Number(v) : v;
	return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 599 ? n : null;
}

function buildNetwork(entries: unknown): DraftNetworkEntry[] {
	const out: DraftNetworkEntry[] = [];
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
				.slice(0, 10),
			url: redactUrl(scalar(e.url), 512),
			status,
			at: text(e.at, 32),
		});
	}
	return out.slice(-MAX_ENTRIES);
}

/** How the attached screenshot was made: only the two known methods, never without a screenshot. */
function buildCapture(capture: unknown, screenshot: unknown): DraftCapture | null {
	const c = fieldsOf(capture);
	const method = c?.method;
	const known = method === "tab" || method === "dom";
	return screenshot && known ? { method, masked: c?.masked === true } : null;
}

/** The reporter's own description is stored as written (bounded only); the context is redacted and bounded. */
export function buildDraft({
	description,
	reporterEmail,
	element,
	diagnostics,
	env,
	config,
	screenshot,
	capture,
}: DraftInput): Draft {
	const e = env || {};
	const cfg = config || {};
	const diag = diagnostics || {};
	const shotCapture = buildCapture(capture, screenshot);
	return {
		description: truncate(scalar(description), DESCRIPTION_MAX),
		reporterEmail: truncate(phpTrim(scalar(reporterEmail)), EMAIL_MAX),
		context: {
			url: redactUrl(scalar(e.href), 2048),
			title: text(e.title, 255),
			locale: text(e.locale, 16),
			timezone: text(e.timezone, 64),
			user_agent: text(e.userAgent, 512),
			viewport: text(e.viewport, 32),
			plugin_version: text(cfg.version, 32),
			wp_page: text(cfg.wpPage, 64),
			element: buildElement(element),
			console: buildConsole(diag.console),
			network: buildNetwork(diag.network),
			...(shotCapture ? { capture: shotCapture } : {}),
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

const label = (labels: ExportLabels | undefined, key: LabelKey): string => {
	const value = labels ? labels[key] : undefined;
	return typeof value === "string" && value !== "" ? value : FALLBACK_LABELS[key];
};
const inline = (v: unknown): string => `\`${String(v).replace(/`/g, "'")}\``;

function elementLines(draft: Draft, labels: ExportLabels | undefined, code: boolean): string[] {
	const el = draft.context.element;
	if (!el) {
		return [label(labels, "wholePage")];
	}
	const wrap = code ? inline : String;
	const lines = [`selector: ${wrap(el.selector)}`, `tag: ${wrap(el.tag)}`];
	if (el.role) lines.push(`role: ${wrap(el.role)}`);
	if (el.name) lines.push(`name: ${wrap(el.name)}`);
	if (el.text) lines.push(`text: ${wrap(el.text)}`);
	lines.push(`rect: ${el.rect.x},${el.rect.y} ${el.rect.width}x${el.rect.height}`);
	return lines;
}

function captureLabel(capture: DraftCapture, labels: ExportLabels | undefined): string {
	const method = label(labels, capture.method === "tab" ? "captureTab" : "captureDom");
	return capture.masked ? `${method} (${label(labels, "captureMasked")})` : method;
}

const CONTEXT_LINES = [
	"url",
	"title",
	"locale",
	"timezone",
	"user_agent",
	"viewport",
	"plugin_version",
	"wp_page",
] as const;

function contextLines(draft: Draft, labels: ExportLabels | undefined, code: boolean): string[] {
	const c = draft.context;
	const wrap = code ? inline : String;
	const lines = CONTEXT_LINES.filter((k) => c[k] !== "").map((k) => `${k}: ${wrap(c[k])}`);
	if (c.capture) {
		lines.push(`${label(labels, "screenshot")}: ${captureLabel(c.capture, labels)}`);
	}
	return lines;
}

function diagnosticLines(draft: Draft, labels: ExportLabels | undefined, heading: (h: string) => string): string[] {
	const c = draft.context;
	const out: string[] = [];
	if (c.console.length > 0) {
		out.push(
			"",
			heading(label(labels, "console")),
			...c.console.map((e) => `- [${e.level}] ${e.at} ${e.message}`.trimEnd()),
		);
	}
	if (c.network.length > 0) {
		out.push(
			"",
			heading(label(labels, "network")),
			...c.network.map((e) => `- ${e.method} ${e.url} -> ${e.status} ${e.at}`.trimEnd()),
		);
	}
	return out;
}

export function toMarkdown(draft: Draft, labels?: ExportLabels): string {
	const title = draft.number ? `${label(labels, "reportTitle")} ${draft.number}` : label(labels, "reportTitle");
	const lines = [`# ${title}`, "", `## ${label(labels, "description")}`, "", draft.description];
	if (draft.reporterEmail) {
		lines.push("", `## ${label(labels, "email")}`, "", draft.reporterEmail);
	}
	lines.push(
		"",
		`## ${label(labels, "selectedElement")}`,
		"",
		...elementLines(draft, labels, true).map((l) => `- ${l}`),
	);
	lines.push(
		"",
		`## ${label(labels, "technicalContext")}`,
		"",
		...contextLines(draft, labels, true).map((l) => `- ${l}`),
	);
	lines.push(...diagnosticLines(draft, labels, (h) => `### ${h}`));
	lines.push("", `_${label(labels, "generatedAt")} ${draft.generatedAt}_`, "");
	return lines.join("\n");
}

export function toText(draft: Draft, labels?: ExportLabels): string {
	const title = draft.number ? `${label(labels, "reportTitle")} ${draft.number}` : label(labels, "reportTitle");
	const lines = [title, "", `${label(labels, "description")}:`, draft.description];
	if (draft.reporterEmail) {
		lines.push("", `${label(labels, "email")}: ${draft.reporterEmail}`);
	}
	lines.push("", `${label(labels, "selectedElement")}:`, ...elementLines(draft, labels, false).map((l) => `  ${l}`));
	lines.push("", `${label(labels, "technicalContext")}:`, ...contextLines(draft, labels, false).map((l) => `  ${l}`));
	lines.push(...diagnosticLines(draft, labels, (h) => `${h}:`));
	lines.push("", `${label(labels, "generatedAt")} ${draft.generatedAt}`, "");
	return lines.join("\n");
}

export function toJson(draft: Draft): string {
	return JSON.stringify(draft, null, 2);
}

/** signalement-AAAAMMJJ-HHmm.{ext}, local time. */
export function reportFileName(date: Date, ext: string): string {
	const p = (n: number): string => String(n).padStart(2, "0");
	const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
	return `signalement-${stamp}.${ext}`;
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
