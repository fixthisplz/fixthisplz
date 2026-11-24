/* Tiny element factory shared by the inspector and the dialog. Text is always set with textContent. */

export const UI_ATTR = "data-fixthisplz-ui";

/** Label lookup: the text of a key, '' when it is missing. */
export type Translate = (key: string) => string;

/** Labels by key, as passed in config.i18n. */
export type Labels = Readonly<Record<string, unknown>>;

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

/** Reads a label from config.i18n; '' when missing (no hardcoded English fallback in the UI). */
export const translator =
	(i18n: Labels | null | undefined): Translate =>
	(key) => {
		const value = i18n ? i18n[key] : undefined;
		return typeof value === "string" ? value : "";
	};
