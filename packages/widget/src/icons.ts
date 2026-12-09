/* Built-in button icons (spec 2026-12-09 §5), a chunk loaded only when button.icon names one; `fixthisplz`, the
 * default, stays in the entry. Original 24×24 stroke drawings, built with DOM calls: no markup is parsed. */

import type { ButtonIcon } from "./options.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Path data of each icon, 24×24 strokes; the hub draws its preview from them too. */
export const ICON_PATHS: Record<Exclude<ButtonIcon, "fixthisplz">, string[]> = {
	bug: [
		"M12 20c-2.2 0-4-1.8-4-4v-4a4 4 0 0 1 8 0v4c0 2.2-1.8 4-4 4z",
		"M12 12v8M9 4l1.5 2.5M15 4l-1.5 2.5",
		"M4 13h4M16 13h4M5 8l3 1.5M19 8l-3 1.5M5 18l3-1.5M19 18l-3-1.5",
	],
	chat: ["M4 4h16v12H10l-6 5z", "M8 9h8M8 12h5"],
	flag: ["M5 21V4", "M5 4h13l-3 4.5 3 4.5H5"],
	question: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17v.01"],
	megaphone: ["M3 9.5h4l9-5v15l-9-5H3z", "M7 14.5 8.5 20h3l-1.3-5", "M19.5 9a4 4 0 0 1 0 6"],
};

/** The icon's <svg>, decorative (the button has its own name); it follows the button's text colour. */
export function builtInIcon(name: Exclude<ButtonIcon, "fixthisplz">): SVGSVGElement {
	const svg = document.createElementNS(SVG_NS, "svg");
	for (const [attribute, value] of Object.entries({
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		"stroke-width": "2",
		"stroke-linecap": "round",
		"stroke-linejoin": "round",
		"aria-hidden": "true",
		focusable: "false",
	})) {
		svg.setAttribute(attribute, value);
	}
	for (const d of ICON_PATHS[name]) {
		const path = document.createElementNS(SVG_NS, "path");
		path.setAttribute("d", d);
		svg.appendChild(path);
	}
	return svg;
}
