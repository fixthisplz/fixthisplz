/* Fonts for the DOM-reconstruction screenshot (spec 5.2). Without the page's fonts, text is drawn with a wider
 * fallback inside boxes whose widths were copied from the page: lines wrap and what follows them moves (admin bar
 * badge and avatar dropped into the content). modern-screenshot embeds the @font-face rules it can read, for the
 * families of the text it cloned; this module adds what it misses:
 * - families used only by ::before/::after (icon fonts such as Dashicons), collected with addFamilies();
 * - fonts declared in cross-origin stylesheets (Google Fonts…), whose rules the page cannot read: their CSS is
 *   fetched again (usually from the browser cache), and only the faces of used families whose unicode-range covers a
 *   drawn character are inlined. */

import { timeoutSignal } from "./async.js";

/** Family (lower case, unquoted) => characters drawn in it. */
export type UsedFonts = Map<string, Set<string>>;

/** A request the loader's network hook must not report as a page failure: the capture's own fetches. */
export type InternalRequestInit = RequestInit & { fixThisPlzInternal: true };

const FONT_FACE_RE = /@font-face\s*\{([^}]*)\}/gi;
const URL_RE = /url\(\s*(['"]?)([^'")]+)\1\s*\)/;
// The whole src declaration: url(), quoted strings and inline data: URLs may hold ';'.
const SRC_RE = /(?:^|;)\s*src\s*:((?:url\([^)]*\)|"[^"]*"|'[^']*'|[^;])*)/i;

/** Same normalisation as the library: unquoted, trimmed, lower case. */
const familyNames = (value: unknown): string[] =>
	String(value || "")
		.split(",")
		.map((name) => name.trim().replace(/["']/g, "").toLowerCase())
		.filter(Boolean);

/** Records each family of a font-family list with the characters drawn in it (the family counts even without text). */
export function addFamilies(used: UsedFonts, fontFamily: unknown, text: unknown): void {
	for (const family of familyNames(fontFamily)) {
		let chars = used.get(family);
		if (!chars) {
			chars = new Set();
			used.set(family, chars);
		}
		for (const char of String(text || "")) {
			chars.add(char);
		}
	}
}

function declaration(block: string, name: string): string {
	const match = new RegExp(`(?:^|;)\\s*${name}\\s*:([^;]*)`, "i").exec(block);
	return match ? (match[1] ?? "").trim() : "";
}

function coversAny(unicodeRange: string, chars: readonly string[]): boolean {
	if (!unicodeRange) {
		return true;
	}
	const ranges = unicodeRange.split(",").map((part) => {
		const [from = "", to = from] = part.trim().replace(/^u\+/i, "").split("-");
		// "U+4??" is a wildcard range.
		return [parseInt(from.replace(/\?/g, "0"), 16), parseInt(to.replace(/\?/g, "F"), 16)] as const;
	});
	for (const char of chars) {
		const code = char.codePointAt(0) ?? Number.NaN;
		if (ranges.some(([a, b]) => code >= a && code <= b)) {
			return true;
		}
	}
	return false;
}

/**
 * @param cssText a stylesheet's text
 * @param baseUrl its URL, for relative font URLs
 * @param used family => characters drawn
 * @returns the faces to inline: their declarations without `src`, and the URL of their first source (the format
 *   the browser prefers comes first).
 */
function selectFontFaces(
	cssText: string,
	baseUrl: string,
	used: UsedFonts,
): Array<{ declarations: string; url: string }> {
	const faces: Array<{ declarations: string; url: string }> = [];
	for (const [, block = ""] of String(cssText || "").matchAll(FONT_FACE_RE)) {
		const families = familyNames(declaration(block, "font-family")).filter((family) => used.has(family));
		if (!families.length) {
			continue;
		}
		// A family seen with no text (an empty element) cannot pick a subset: every face is kept.
		const chars = families.flatMap((family) => [...(used.get(family) ?? [])]);
		if (chars.length && !coversAny(declaration(block, "unicode-range"), chars)) {
			continue;
		}
		const srcDeclaration = SRC_RE.exec(block);
		const src = srcDeclaration && URL_RE.exec(srcDeclaration[1] ?? "");
		if (!srcDeclaration || !src) {
			continue;
		}
		const declarations = block
			.replace(srcDeclaration[0], ";")
			.split(";")
			.map((d) => d.trim())
			.filter((d) => d && !/^src\s*:/i.test(d))
			.join("; ");
		faces.push({ declarations, url: new URL(src[2] ?? "", baseUrl).href });
	}
	return faces;
}

// Same bound as the library's own requests: a slow font server must not stall the capture.
const FETCH_TIMEOUT_MS = 5000;

async function fetchOk(url: string): Promise<Response> {
	// fixThisPlzInternal: the loader's fetch hook must not report the capture's own requests as page failures.
	const init: InternalRequestInit = {
		fixThisPlzInternal: true,
		mode: "cors",
		credentials: "omit",
		signal: timeoutSignal(FETCH_TIMEOUT_MS),
	};
	const response = await fetch(url, init);
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
	return response;
}

// The font ends up inside url("…") in a <style>: its type comes from this list, never from the server's
// Content-Type (a crafted one could close the string and the rule), and every data URL must match SAFE_DATA_URL.
const FONT_TYPES: Readonly<Record<string, string>> = {
	woff2: "font/woff2",
	woff: "font/woff",
	ttf: "font/ttf",
	otf: "font/otf",
};
const SAFE_DATA_URL = /^data:[\w.+/-]+(;[\w.+-]+=[\w.+-]+)*;base64,[A-Za-z0-9+/=]+$/;

async function fetchFontDataUrl(url: string): Promise<string> {
	const bytes = new Uint8Array(await (await fetchOk(url)).arrayBuffer());
	let binary = "";
	for (let i = 0; i < bytes.length; i += 32768) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
	}
	const extension = (new URL(url).pathname.split(".").pop() ?? "").toLowerCase();
	return `data:${FONT_TYPES[extension] || "application/octet-stream"};base64,${btoa(binary)}`;
}

/** URLs of the stylesheets whose rules the page cannot read (cross-origin without CORS). */
export function crossOriginSheets(
	styleSheets: Iterable<Pick<CSSStyleSheet, "cssRules" | "href">> | null | undefined,
): string[] {
	return Array.from(styleSheets || []).flatMap((sheet) => {
		try {
			void sheet.cssRules;
			return [];
		} catch {
			return sheet.href ? [sheet.href] : [];
		}
	});
}

/**
 * Appends the used faces of those stylesheets, with their font inlined, to the library's <style>. Never rejects:
 * a font that cannot be fetched is drawn with the fallback, as before.
 */
export async function embedCrossOriginFonts({
	hrefs,
	used,
	styleElement,
	ownerDocument,
}: {
	hrefs: readonly string[];
	used: UsedFonts;
	styleElement: Pick<Node, "appendChild"> | null | undefined;
	ownerDocument: Pick<Document, "createTextNode">;
}): Promise<void> {
	if (!styleElement || !used.size) {
		return;
	}
	await Promise.all(
		hrefs.map(async (href) => {
			try {
				const faces = selectFontFaces(await (await fetchOk(href)).text(), href, used);
				const fonts = await Promise.all(
					faces.map(({ url }) => (url.startsWith("data:") ? url : fetchFontDataUrl(url).catch(() => ""))),
				);
				const rules = faces.flatMap(({ declarations }, i) => {
					const font = fonts[i] ?? "";
					return SAFE_DATA_URL.test(font) ? [`@font-face{${declarations};src:url("${font}")}`] : [];
				});
				if (rules.length) {
					styleElement.appendChild(ownerDocument.createTextNode(`\n${rules.join("\n")}\n`));
				}
			} catch {
				// unreachable stylesheet or font: fallback font for it
			}
		}),
	);
}
