/* Opt-in masking of the DOM-reconstruction screenshot (spec 5.2): runs on the library's
 * CLONE only, never on the page. Field values become bullets, editable regions too, and sensitive parts get a solid
 * fill. The rules of what is masked come from sensitive.js. */

import { FIELD_TAGS, isEditable, KEEP_VALUE_TYPES, MASK_FILL, matchesAny, sensitiveList } from "./sensitive.js";

const BULLETS = "••••••";
const REPLACED_TAGS = new Set(["IMG", "VIDEO", "CANVAS", "IFRAME", "SVG", "OBJECT", "EMBED", "PICTURE"]);

/** Sets an inline style that wins over the page's own !important rules. */
export function important(
	node: { style: Pick<CSSStyleDeclaration, "setProperty"> },
	name: string,
	value: string,
): void {
	node.style.setProperty(name, value, "important");
}

/** A cloned element: style is set on HTML and SVG elements alike. */
type ClonedElement = Element & ElementCSSInlineStyle;

function replaceText(node: Element, text: string): void {
	while (node.firstChild) {
		node.removeChild(node.firstChild);
	}
	if (text) {
		node.appendChild(node.ownerDocument.createTextNode(text));
	}
}

function maskField(node: Element): void {
	const tag = String(node.tagName).toUpperCase();
	if (tag === "INPUT") {
		const type = (node.getAttribute("type") || "text").toLowerCase();
		if (type === "password") {
			node.setAttribute("value", BULLETS); // always, so not even the length shows
		} else if (type === "hidden" || type === "file") {
			node.setAttribute("value", "");
		} else if (!KEEP_VALUE_TYPES.has(type) && (node.getAttribute("value") || "") !== "") {
			node.setAttribute("value", BULLETS);
		}
	} else if (tag === "TEXTAREA") {
		const had = (node.getAttribute("value") || node.textContent || "") !== "";
		node.removeAttribute("value");
		replaceText(node, had ? BULLETS : "");
	} else if (tag === "SELECT") {
		node.removeAttribute("value");
		replaceText(node, "");
		const option = node.ownerDocument.createElement("option");
		option.textContent = BULLETS;
		option.setAttribute("selected", "");
		node.appendChild(option);
	}
}

function fillSensitive(node: ClonedElement): void {
	// Same box, solid fill; everything inside is hidden (descendants included).
	important(node, "background", MASK_FILL);
	important(node, "color", "transparent");
	important(node, "-webkit-text-fill-color", "transparent");
	important(node, "text-shadow", "none");
	important(node, "border-color", MASK_FILL);
	if (REPLACED_TAGS.has(String(node.tagName).toUpperCase())) {
		important(node, "opacity", "0");
	}
	const stack = Array.from(node.childNodes || []);
	for (let child = stack.pop(); child; child = stack.pop()) {
		if (child.nodeType === 1) {
			important(child as ClonedElement, "visibility", "hidden"); // nodeType 1: an element
			stack.push(...Array.from(child.childNodes || []));
		}
	}
}

/** Runs on the cloned tree, never on the page; returns the boxes it filled. */
function maskClone(root: Node, sensitiveSelectors: unknown = []): ClonedElement[] {
	if (root?.nodeType !== 1) {
		return [];
	}
	const selectors = sensitiveList(sensitiveSelectors);
	const sensitive: ClonedElement[] = [];
	const stack: Node[] = [root];
	for (let node = stack.pop(); node; node = stack.pop()) {
		if (node.nodeType !== 1) {
			continue;
		}
		const el = node as ClonedElement; // nodeType 1: an element
		if (FIELD_TAGS.has(String(el.tagName).toUpperCase())) {
			maskField(el);
		} else if (isEditable(el)) {
			replaceText(el, BULLETS);
		}
		if (matchesAny(el, selectors)) {
			sensitive.push(el);
		}
		stack.push(...Array.from(el.childNodes || []));
	}
	sensitive.forEach(fillSensitive);
	return sensitive;
}

/** What runs on each cloned subtree: maskClone when the site enabled masking, nothing otherwise. */
export const cloneMasker = (mask: unknown, sensitiveSelectors: unknown = []): ((clone: Node) => Element[]) =>
	mask === true ? (clone) => maskClone(clone, sensitiveSelectors) : () => [];
