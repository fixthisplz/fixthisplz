/* Elements of the screenshot annotation editor (spec 5.2, annotation), without behaviour: toolbar (tools, colour
 * palette, sizes, edit buttons), the canvas fitted in the stage, Cancel and Apply. annotate-editor.js wires them. */

import { ANNOTATION_COLOR, SIZES, type Size } from "./annotate-common.js";
import type { DrawType } from "./annotate-shapes.js";
import type { Translate } from "./dom.js";
import { make, UI_ATTR } from "./dom.js";
import type { MessageKey } from "./i18n.js";

/** An editor tool: a shape type to draw, text, or select. */
export type Tool = DrawType | "text" | "select";

const TOOLS: ReadonlyArray<readonly [Tool, MessageKey]> = [
	["rect", "toolRectangle"],
	["arrow", "toolArrow"],
	["pen", "toolPen"],
	["text", "toolText"],
	["mask", "toolHide"],
	["select", "toolSelect"],
];
// Saturated enough to read on screenshots, even as a thin outline (hence a dark yellow).
const PALETTE: ReadonlyArray<readonly [string, MessageKey]> = [
	[ANNOTATION_COLOR, "colorRed"],
	["#f26c0d", "colorOrange"],
	["#f0b400", "colorYellow"],
	["#1e9e3a", "colorGreen"],
	["#1d6fe0", "colorBlue"],
	["#1d2327", "colorBlack"],
];
const SIZE_LABELS: Readonly<Record<Size, MessageKey>> = {
	small: "sizeSmall",
	medium: "sizeMedium",
	large: "sizeLarge",
};
const DOT = 10; // CSS px, diameter of the medium size's dot; the others follow the preset factors

/** Marks the button of value as the pressed one of buttons (value => button). */
export function pressOnly<V>(buttons: ReadonlyMap<V, HTMLElement>, value: V): void {
	buttons.forEach((node, v) => {
		node.setAttribute("aria-pressed", String(v === value));
	});
}

/** The editor's elements. */
export interface EditorView {
	root: HTMLDivElement;
	panel: HTMLDivElement;
	canvas: HTMLCanvasElement;
	fitBox: HTMLDivElement;
	/** Tool name => button. */
	toolButtons: Map<Tool, HTMLButtonElement>;
	/** Colour => button. */
	colorButtons: Map<string, HTMLButtonElement>;
	/** SIZES key => button. */
	sizeButtons: Map<Size, HTMLButtonElement>;
	deleteButton: HTMLButtonElement;
	undoButton: HTMLButtonElement;
	clearButton: HTMLButtonElement;
	cancelButton: HTMLButtonElement;
	applyButton: HTMLButtonElement;
}

/** Builds the editor for a width x height screenshot (native canvas size). */
export function buildEditorView(t: Translate, width: number, height: number): EditorView {
	const button = (key: MessageKey, extra = ""): HTMLButtonElement =>
		make("button", { type: "button", class: `fixthisplz-btn ${extra}`.trim(), text: t(key) });
	const toolButtons = new Map(TOOLS.map(([name, key]) => [name, button(key)]));
	const colorButtons = new Map(
		PALETTE.map(([value, key]) => {
			const swatch = make("span", { class: "fixthisplz-annot-swatch" });
			swatch.style.background = value;
			return [
				value,
				make(
					"button",
					{ type: "button", class: "fixthisplz-btn fixthisplz-annot-choice", "aria-label": t(key), title: t(key) },
					[swatch],
				),
			];
		}),
	);
	const sizeButtons = new Map(
		// Object.entries types keys as string; those of SIZE_LABELS are sizes.
		(Object.entries(SIZE_LABELS) as Array<[Size, MessageKey]>).map(([size, key]) => {
			const dot = make("span", { class: "fixthisplz-annot-dot" });
			dot.style.width = dot.style.height = `${Math.round(DOT * SIZES[size])}px`;
			return [
				size,
				make(
					"button",
					{ type: "button", class: "fixthisplz-btn fixthisplz-annot-choice", "aria-label": t(key), title: t(key) },
					[dot],
				),
			];
		}),
	);
	const canvas = make("canvas", {
		class: "fixthisplz-annot-canvas",
		width,
		height,
		role: "img",
		"aria-label": t("screenshotPreview"),
	});
	const deleteButton = button("deleteShape");
	const undoButton = button("undoShape");
	const clearButton = button("clearShapes");
	const cancelButton = button("cancel");
	const applyButton = button("applyAnnotations", "fixthisplz-btn-primary");
	const fitBox = make("div", { class: "fixthisplz-annot-fit" }, [canvas]);
	const panel = make(
		"div",
		{ class: "fixthisplz-annot", role: "dialog", "aria-modal": "true", "aria-label": t("annotate") },
		[
			make("div", { class: "fixthisplz-annot-bar" }, [
				make("div", { class: "fixthisplz-row" }, [...toolButtons.values()]),
				make("div", { class: "fixthisplz-row" }, [
					make("div", { class: "fixthisplz-row", role: "group", "aria-label": t("annotationColor") }, [
						...colorButtons.values(),
					]),
					make("div", { class: "fixthisplz-row", role: "group", "aria-label": t("annotationSize") }, [
						...sizeButtons.values(),
					]),
				]),
				make("div", { class: "fixthisplz-row" }, [deleteButton, undoButton, clearButton]),
			]),
			make("div", { class: "fixthisplz-annot-stage" }, [fitBox]),
			make("div", { class: "fixthisplz-annot-bar fixthisplz-annot-actions" }, [cancelButton, applyButton]),
		],
	);
	const root = make("div", { id: "fixthisplz-annotator", class: "fixthisplz-ui", [UI_ATTR]: true }, [panel]);
	return {
		canvas,
		toolButtons,
		colorButtons,
		sizeButtons,
		deleteButton,
		undoButton,
		clearButton,
		cancelButton,
		applyButton,
		fitBox,
		panel,
		root,
	};
}
