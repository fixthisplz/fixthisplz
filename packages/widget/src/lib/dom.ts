/* Tiny element factory shared by the inspector and the dialog (text is always set with textContent), and the two
 * helpers every UI module needs inside the shadow root. */

import type { MessageKey } from "./i18n.js";

export const UI_ATTR = "data-fixthisplz-ui";

/** Label lookup by key (see translator() in i18n.ts). */
export type Translate = (key: MessageKey) => string;

export type Props = Readonly<Record<string, string | number | boolean | null | undefined>>;

export function make<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	props: Props = {},
	children: ReadonlyArray<Node | null | false | undefined> = [],
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(props)) {
		if (value === false || value === null || value === undefined) {
			continue;
		}
		if (key === "text") {
			node.textContent = String(value);
		} else if (key === "class") {
			node.className = String(value);
		} else {
			node.setAttribute(key, value === true ? "" : String(value));
		}
	}
	node.append(...children.filter((child): child is Node => Boolean(child)));
	return node;
}

/**
 * The focused element of node's tree. Inside the widget's shadow root, document.activeElement is the host element:
 * this is the shadow root's activeElement instead (null when the focus is outside that root).
 */
export const activeElementOf = (node: Node): Element | null =>
	(node.getRootNode() as Document | ShadowRoot).activeElement ?? null;

/** True when the event comes from the widget's UI. Its target is retargeted to the host: read the composed path. */
export const fromOwnUi = (event: Event): boolean =>
	event.composedPath().some((node) => (node as Partial<Element>).hasAttribute?.(UI_ATTR) === true);
