/* Screenshot of the visible part of the page (spec 5.2), the fallback without real capture. Works on
 * modern-screenshot's CLONE only; the plugin UI is filtered out. When the site enables masking (opt-in),
 * clone-mask.js masks the clone. This module and modern-screenshot are both imported lazily, on first use.
 *
 * Speed: the library clones and styles every node it is given. Only boxes that intersect the viewport (and
 * their ancestors) are cloned deeply; any other element is cloned alone (its computed width/height are copied,
 * so the layout does not move) with its children and its images dropped, except inline-level boxes.
 *
 * Fidelity: the page's fonts are embedded (capture-fonts.js), icon fonts of pseudo-elements and cross-origin
 * stylesheets included; text in another font wraps differently and moves what follows it. */

import { addFamilies, crossOriginSheets, embedCrossOriginFonts, type InternalRequestInit } from "./capture-fonts.js";
import { cloneMasker, important } from "./clone-mask.js";
import { UI_ATTR } from "./dom.js";
import { encodeJpeg } from "./jpeg.js";
import { createPseudoRepair } from "./pseudo-repair.js";

// Images already on screen are loaded: do not wait for lazy images further down the page.
const WAIT_FOR_LOAD_MS = 300;
// A slow or dead image must not stall the capture (library default: 30 s).
const ASSET_TIMEOUT_MS = 5000;

let vendorPromise: Promise<typeof import("modern-screenshot")> | null = null;
function loadVendor(): Promise<typeof import("modern-screenshot")> {
	if (!vendorPromise) {
		vendorPromise = import("modern-screenshot").catch((error: unknown) => {
			vendorPromise = null;
			throw error;
		});
	}
	return vendorPromise;
}

const parentOf = (node: Node): Node | null =>
	node.parentNode && node.parentNode.nodeType === 11 ? (node.parentNode as ShadowRoot).host : node.parentNode;

const SVG_NS = "http://www.w3.org/2000/svg";
// Referenced through url(#…) or <use>: they have no box, but a visible graphic may need them.
const SVG_DEFINITIONS =
	"defs, symbol, linearGradient, lineargradient, radialGradient, radialgradient, clipPath, clippath, mask, filter, pattern, marker";
const isSvg = (node: Node | null): boolean =>
	Boolean(node && node.nodeType === 1 && (node as Element).namespaceURI === SVG_NS);

function markPath(set: WeakSet<Node>, from: Node | null): void {
	for (let n = from; n && n.nodeType === 1 && !set.has(n); n = parentOf(n)) {
		set.add(n);
	}
}

/**
 * One read-only pass. visible: boxes that intersect the viewport, plus their ancestors. needed: the path to every
 * <svg> holding definitions (sprites, gradients…), which may sit in a hidden or off-screen container. Walks into open
 * shadow roots, except the widget's own (its host is never cloned).
 */
export function viewportTree(width: number, height: number): { visible: WeakSet<Node>; needed: WeakSet<Node> } {
	const visible = new WeakSet<Node>();
	const needed = new WeakSet<Node>();
	const roots: ParentNode[] = [document];
	for (let root = roots.pop(); root; root = roots.pop()) {
		for (const el of root.querySelectorAll("*")) {
			if (el.hasAttribute(UI_ATTR)) {
				continue;
			}
			if (el.shadowRoot) {
				roots.push(el.shadowRoot);
			}
			if (el.tagName.toLowerCase() === "svg" && isSvg(el) && el.querySelector(SVG_DEFINITIONS)) {
				markPath(needed, el);
			}
			if (el.getClientRects().length === 0) {
				continue; // display:none / contents: no box of its own
			}
			const r = el.getBoundingClientRect();
			if (r.right < 0 || r.bottom < 0 || r.left > width || r.top > height) {
				continue;
			}
			markPath(visible, el);
		}
	}
	visible.add(document.documentElement);
	if (document.body) {
		visible.add(document.body);
	}
	return { visible, needed };
}

export interface CutFilterOptions {
	visible: WeakSet<Node>;
	needed: WeakSet<Node>;
	ownerDocument: Document;
	isInline?: (node: Element) => boolean;
}

/**
 * The library's filter. An element whose parent keeps its children but which is itself off-screen is cloned
 * alone (the library copies its computed width/height, so the layout holds): takeShallow() tells the very next
 * onCloneEachNode call that this clone is that lone element, since none of its children get cloned. Inline-level
 * boxes are the exception, cloned whole: emptied, an inline loses its text (the paragraph reflows) and an
 * inline-block sits on its bottom edge instead of its text baseline (the whole line moves down).
 */
export function createCutFilter({
	visible,
	needed,
	ownerDocument,
	isInline = (n) => getComputedStyle(n).display.startsWith("inline"),
}: CutFilterOptions): { filter(node: Node): boolean; takeShallow(): boolean } {
	let shallow = false;
	const whole = new WeakSet<Node>();
	const keepsChildren = (n: Node): boolean => visible.has(n) || needed.has(n) || whole.has(n);
	return {
		filter(node) {
			if (node.nodeType === 1 && (node as Element).hasAttribute(UI_ATTR)) {
				return false;
			}
			if (node.ownerDocument !== ownerDocument) {
				return true; // same-origin iframe content: rects are not in our coordinates
			}
			const parent = parentOf(node);
			const hasParent = Boolean(parent && parent.nodeType === 1);
			if (parent && hasParent && isSvg(parent)) {
				return true; // SVG content is never cut: <defs>, gradients, clip paths, masks have no box
			}
			if (parent && hasParent && whole.has(parent)) {
				if (node.nodeType === 1) {
					whole.add(node);
				}
				return true;
			}
			if (parent && hasParent && !keepsChildren(parent)) {
				return false; // inside an off-screen box
			}
			if (node.nodeType !== 1) {
				return !hasParent || (parent !== null && visible.has(parent));
			}
			const el = node as Element; // nodeType 1: an Element
			if (keepsChildren(el) || isSvg(el)) {
				return true; // on screen, on the way to an SVG sprite, or an <svg> (never cut)
			}
			if (parent && hasParent && !visible.has(parent)) {
				return false; // off-screen content next to a sprite path
			}
			if (isInline(el)) {
				whole.add(el);
				return true;
			}
			shallow = el.tagName !== "IFRAME";
			return true;
		},
		takeShallow() {
			const was = shallow;
			shallow = false;
			return was;
		},
	};
}

/** A shallow clone of an off-screen element keeps its box but loads nothing. */
function stripResources(clone: HTMLElement): void {
	for (const attr of ["src", "srcset", "poster", "href", "xlink:href", "data"]) {
		if (clone.hasAttribute?.(attr)) {
			clone.removeAttribute(attr);
		}
	}
	if (clone.style) {
		for (const prop of [
			"background-image",
			"border-image-source",
			"list-style-image",
			"mask-image",
			"-webkit-mask-image",
		]) {
			important(clone, prop, "none");
		}
	}
}

/**
 * Styles of the cloned <html>: pulled up and left by the page scroll with margins (a transform would make fixed
 * boxes scroll away), on top of the page's own <html> margin (WordPress adds margin-top: 32px for the admin bar on
 * the front end: overriding it would slide the content under the bar).
 */
export function rootShift({
	scrollX,
	scrollY,
	height,
	marginTop,
	marginLeft,
}: {
	scrollX: number;
	scrollY: number;
	height: number;
	marginTop: string;
	marginLeft: string;
}): Record<string, string> {
	const px = (value: string): number => parseFloat(value) || 0;
	return {
		height: "auto",
		"min-height": `${scrollY + height}px`,
		"margin-top": `${px(marginTop) - scrollY}px`,
		"margin-left": `${px(marginLeft) - scrollX}px`,
		overflow: "visible",
	};
}

function pageBackground(): string {
	for (const el of [document.documentElement, document.body]) {
		if (!el) continue;
		const color = getComputedStyle(el).backgroundColor;
		if (color && color !== "transparent" && !/rgba\(.*,\s*0\)$/.test(color)) {
			return color;
		}
	}
	return "#ffffff";
}

/** @returns JPEG of the viewport, <= 5 MB. */
export async function captureVisible({
	mask = false,
	sensitiveSelectors = [],
}: {
	mask?: boolean;
	sensitiveSelectors?: unknown;
}): Promise<Blob> {
	const { createContext, destroyContext, domToCanvas } = await loadVendor();
	const width = window.innerWidth;
	const height = window.innerHeight;
	const { marginTop, marginLeft } = getComputedStyle(document.documentElement);
	const shift = rootShift({ scrollX: window.scrollX, scrollY: window.scrollY, height, marginTop, marginLeft });
	const cut = createCutFilter({ ...viewportTree(width, height), ownerDocument: document });
	const bodyTransforms = new WeakMap<Node, string>();
	const pseudo = createPseudoRepair({ ownerDocument: document });
	const maskTree = cloneMasker(mask, sensitiveSelectors);
	// Tagged so the loader's network hook does not log the library's own asset fetches as page failures.
	const requestInit: InternalRequestInit = { cache: "force-cache", fixThisPlzInternal: true };

	const context = await createContext(document.documentElement, {
		width,
		height,
		scale: 1,
		timeout: WAIT_FOR_LOAD_MS,
		backgroundColor: pageBackground(),
		// Inner scroll containers keep their position (the document's own scroll is handled below).
		features: { restoreScrollPosition: true },
		fetch: { requestInit },
		filter: (node) => {
			const keep = cut.filter(node);
			if (keep) {
				pseudo.enter(node);
			}
			return keep;
		},
		onCloneEachNode: (clone) => {
			pseudo.leave(clone);
			if (clone.nodeType !== 1) {
				return;
			}
			const el = clone as HTMLElement; // nodeType 1: an element
			if (el.tagName === "BODY") {
				bodyTransforms.set(el, el.style.transform);
			}
			if (cut.takeShallow()) {
				stripResources(el);
			}
		},
		onCloneNode: async (clone) => {
			const filled = maskTree(clone);
			if (clone.nodeType !== 1) {
				return;
			}
			const root = clone as HTMLElement; // nodeType 1: the cloned <html>
			pseudo.apply(context.svgStyleElement, filled); // filled with the copied pseudo-elements by now
			// The library embeds the readable @font-face rules of these families right after this hook.
			pseudo.fonts.forEach((chars, family) => {
				addFamilies(context.fontFamilies, family, [...chars].join(""));
			});
			await embedCrossOriginFonts({
				hrefs: crossOriginSheets(document.styleSheets),
				used: context.fontFamilies,
				styleElement: context.svgStyleElement,
				ownerDocument: document,
			});
			// restoreScrollPosition also translated <body> by the page scroll: undo it, rootShift() moves the document.
			for (const child of Array.from(root.children)) {
				if (child.tagName === "BODY") {
					(child as HTMLElement).style.transform = bodyTransforms.get(child) || ""; // tag BODY
				}
			}
			for (const [name, value] of Object.entries(shift)) {
				important(root, name, value);
			}
		},
	});
	context.timeout = ASSET_TIMEOUT_MS; // the short wait above was only for the page's own images

	let canvas: HTMLCanvasElement;
	try {
		canvas = await domToCanvas(context);
	} finally {
		destroyContext(context);
	}

	return encodeJpeg(canvas);
}
