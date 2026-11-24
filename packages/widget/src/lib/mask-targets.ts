/* Geometry of the OPT-IN masks on the real tab capture (off by default, best effort):
 * which elements to cover and where they are on screen (CSS px of the viewport).
 * Known limits: fields inside CLOSED shadow roots are not reached; pinch-zoom and transformed frames are not
 * compensated. */

import { UI_ATTR } from "./dom.js";
import { FIELD_TAGS, isEditable, KEEP_VALUE_TYPES, matchesAny, sensitiveList } from "./sensitive.js";

const MARGIN = 2;

/** An element to cover, with the same-origin frames it sits in (outermost first). */
export interface MaskTarget {
	el: Element;
	frames: HTMLIFrameElement[];
}

/** A viewport rectangle in CSS pixels. */
export interface MaskRect {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** An image rectangle in image pixels. */
export interface ImageRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

function isMaskedField(node: Element): boolean {
	const tag = String(node.tagName).toUpperCase();
	if (!FIELD_TAGS.has(tag)) {
		return isEditable(node);
	}
	const type = (node.getAttribute("type") || "text").toLowerCase();
	return tag !== "INPUT" || (type !== "hidden" && !KEEP_VALUE_TYPES.has(type));
}

function frameDocument(node: HTMLIFrameElement): Document | null {
	try {
		return node.contentDocument || null;
	} catch {
		return null;
	}
}

/**
 * Every element to cover: { el, frames (same-origin frames it sits in, outermost first) }. Walks open shadow
 * roots; a frame whose document is not readable (other origin) is covered whole, since it may hold fields.
 */
export function listMaskTargets(root: Node, sensitiveSelectors: unknown = []): MaskTarget[] {
	const selectors = sensitiveList(sensitiveSelectors);
	const targets: MaskTarget[] = [];
	const stack: Array<{ node: Node | null | undefined; frames: HTMLIFrameElement[]; inSensitive: boolean }> = [
		{ node: root, frames: [], inSensitive: false },
	];
	for (let item = stack.pop(); item; item = stack.pop()) {
		const { node, frames, inSensitive } = item;
		if (!node || (node.nodeType !== 1 && node.nodeType !== 11)) {
			continue;
		}
		let sensitive = inSensitive;
		const children: Node[] = Array.from(node.childNodes || []);
		if (node.nodeType === 1) {
			const el = node as Element; // nodeType 1: an Element
			if (el.getAttribute(UI_ATTR) !== null) {
				continue;
			}
			sensitive = inSensitive || matchesAny(el, selectors);
			if (sensitive || isMaskedField(el)) {
				targets.push({ el, frames });
			}
			if (String(el.tagName).toUpperCase() === "IFRAME") {
				const frame = el as HTMLIFrameElement; // tag IFRAME
				const doc = frameDocument(frame);
				if (!doc) {
					if (!sensitive) targets.push({ el, frames });
				} else if (doc.documentElement) {
					stack.push({ node: doc.documentElement, frames: [...frames, frame], inSensitive: sensitive });
				}
			}
			if (el.shadowRoot) {
				children.push(el.shadowRoot);
			}
		}
		for (let i = children.length - 1; i >= 0; i -= 1) {
			stack.push({ node: children[i], frames, inSensitive: sensitive });
		}
	}
	return targets;
}

/**
 * Viewport rectangle (CSS px, top document) of a target, shifted and clipped through its frames; empty when it
 * has no visible box. Best effort (opt-in masking): no pinch-zoom or transformed-frame handling.
 */
export function measureTarget(
	{ el, frames }: MaskTarget,
	getStyle: (n: Element) => Pick<CSSStyleDeclaration, "paddingLeft" | "paddingTop"> = (n) => getComputedStyle(n),
): MaskRect[] {
	if (el.getClientRects().length === 0) {
		return [];
	}
	const r = el.getBoundingClientRect();
	let b = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
	for (let i = frames.length - 1; i >= 0; i -= 1) {
		const frame = frames[i] as HTMLIFrameElement; // i is within frames
		const f = frame.getBoundingClientRect();
		const style = getStyle(frame);
		const x = f.left + frame.clientLeft + parseFloat(style.paddingLeft || "0");
		const y = f.top + frame.clientTop + parseFloat(style.paddingTop || "0");
		b = {
			left: Math.max(b.left + x, f.left),
			top: Math.max(b.top + y, f.top),
			right: Math.min(b.right + x, f.right),
			bottom: Math.min(b.bottom + y, f.bottom),
		};
	}
	if (b.right <= b.left || b.bottom <= b.top) {
		return [];
	}
	return [{ left: b.left, top: b.top, width: b.right - b.left, height: b.bottom - b.top }];
}

/** CSS-pixel viewport rectangles → image rectangles (margin around each, clamped, empty ones dropped). */
export function scaleRects(
	rects: readonly MaskRect[],
	image: { width: number; height: number },
	viewport: { width: number; height: number },
	margin = MARGIN,
): ImageRect[] {
	const sx = image.width / viewport.width;
	const sy = image.height / viewport.height;
	const out: ImageRect[] = [];
	for (const r of rects) {
		const x1 = Math.max(0, Math.floor((r.left - margin) * sx));
		const y1 = Math.max(0, Math.floor((r.top - margin) * sy));
		const x2 = Math.min(image.width, Math.ceil((r.left + r.width + margin) * sx));
		const y2 = Math.min(image.height, Math.ceil((r.top + r.height + margin) * sy));
		if (x2 > x1 && y2 > y1) {
			out.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
		}
	}
	return out;
}

const MARKER_MARGIN = 4; // CSS pixels between the picked element and the rectangle drawn around it

/** The picked element's box on screen (CSS pixels), measured with the masks; [] when it has none. */
export const measureMarker = (el: Element | null | undefined): MaskRect[] =>
	el ? measureTarget({ el, frames: [] }) : [];

/** That box in image pixels, with a margin so the rectangle does not cover the element; null when off the image. */
export function scaleMarker(
	rects: readonly MaskRect[],
	image: { width: number; height: number },
	viewport: { width: number; height: number },
): ImageRect | null {
	return scaleRects(rects, image, viewport, MARKER_MARGIN)[0] ?? null;
}
