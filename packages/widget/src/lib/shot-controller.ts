/* The optional screenshot of the report dialog (spec 5.2): checkbox, preview, Annotate, Retake and Remove. Only the
 * latest capture run counts; an abandoned one (box unchecked, Retake, dialog closed) is stopped at once.
 * A new capture starts with a rectangle around the picked element, an ordinary annotation the visitor can move or
 * delete in the editor.
 * Owns the shot state: the original capture, the shapes drawn on it, and the image previewed, sent and downloaded
 * (the original, or the original with the shapes burnt in). */

import type { Shape } from "./annotate-shapes.js";
import { activeElementOf, type Translate } from "./dom.js";
import { CaptureTooLargeError } from "./jpeg.js";
// Static import (small): getDisplayMedia must be reached synchronously from the visitor's click.
import { CaptureDeniedError, type ScreenshotOptions, type ScreenshotResult, takeScreenshot } from "./tab-capture.js";

function captureMessage(error: unknown, t: Translate): string {
	if (error instanceof CaptureDeniedError) {
		return t("errorCaptureDenied");
	}
	return error instanceof CaptureTooLargeError ? t("errorCaptureTooLarge") : t("errorCapture");
}

/** The annotation editor module, or a stand-in in the tests. */
export interface EditorModule {
	editScreenshot(options: {
		t: Translate;
		ui: ShadowRoot;
		original: Blob;
		shapes: readonly Shape[];
		signal?: AbortSignal;
	}): Promise<{ shapes: readonly Shape[]; blob: Blob } | null>;
}

/** Draws shapes on a screenshot (annotate-render.js, or a stand-in in the tests). */
export type RenderShapes = (original: Blob, shapes: readonly Shape[]) => Promise<Blob>;

// The editor is not needed until the first click on Annotate: kept out of the dialog's initial load.
const loadEditor = (): Promise<EditorModule> => import("./annotate-editor.js");
// Same for the drawing code, until a capture has a marker.
const renderMarked: RenderShapes = (original, shapes) =>
	import("./annotate-render.js").then(({ renderShapes }) => renderShapes(original, shapes));

/** The dialog elements the controller uses. */
export interface ShotView {
	root: HTMLElement;
	panel: Pick<HTMLElement, "contains">;
	shotBox: HTMLInputElement;
	shotStatus: HTMLElement;
	shotImage: HTMLImageElement;
	shotPreview: HTMLElement;
	annotateButton: HTMLElement;
	retakeButton: HTMLElement;
	removeButton: HTMLElement;
}

export interface ShotControllerOptions {
	view: ShotView;
	t: Translate;
	/** The widget's shadow root, where the editor opens. */
	ui: ShadowRoot;
	/** The takeScreenshot options, without signal and highlight. */
	capture: Omit<ScreenshotOptions, "signal" | "highlight">;
	/** The element the report is about at the time of the capture (null for the whole page). */
	highlight?: () => Element | null;
	isClosed: () => boolean;
	/** The shot changed. */
	onChange: () => void;
	/** The capture (replaced in the tests). */
	take?: (options: ScreenshotOptions) => Promise<ScreenshotResult>;
	/** The editor module (replaced in the tests). */
	editor?: () => Promise<EditorModule>;
	/** The marker drawing (replaced in the tests). */
	render?: RenderShapes;
}

export interface ShotController {
	readonly blob: Blob | null;
	readonly info: { method: "tab" | "dom"; masked: boolean } | null;
	readonly capturing: boolean;
	drop(): void;
}

export function createShotController({
	view,
	t,
	ui,
	capture,
	highlight = () => null,
	isClosed,
	onChange,
	take = takeScreenshot,
	editor = loadEditor,
	render = renderMarked,
}: ShotControllerOptions): ShotController {
	const { root, panel, shotBox, shotStatus, shotImage, shotPreview, annotateButton, retakeButton, removeButton } = view;
	let original: Blob | null = null; // the capture as taken, never modified
	let shapes: readonly Shape[] = []; // annotations on original, in its native pixels
	let shot: Blob | null = null; // what is previewed, sent and downloaded
	let shotInfo: ShotController["info"] = null; // { method: 'tab'|'dom', masked } of the current shot, sent with the report
	let shotUrl = "";
	let captureRun = 0;
	let captureAbort: AbortController | null = null; // stops the capture stream as soon as its run is stale
	let capturing = false;
	let editing: AbortController | null = null; // closes the open editor when the dialog goes (destroy())

	function show(blob: Blob | null): void {
		shot = blob;
		if (shotUrl) {
			URL.revokeObjectURL(shotUrl);
			shotUrl = "";
		}
		shotImage.removeAttribute("src");
		if (blob) {
			shotUrl = URL.createObjectURL(blob);
			shotImage.src = shotUrl;
		}
		shotPreview.hidden = !blob;
	}

	function dropShot(): void {
		captureRun += 1; // any capture still running is now stale
		captureAbort?.abort();
		captureAbort = null;
		editing?.abort();
		editing = null;
		capturing = false;
		original = null;
		shapes = [];
		shotInfo = null;
		show(null);
		onChange();
	}

	// No await before takeScreenshot(): the browser's capture prompt needs the visitor's gesture.
	async function takeShot(): Promise<void> {
		dropShot();
		const run = captureRun;
		captureAbort = new AbortController();
		capturing = true;
		shotStatus.textContent = t("capturing");
		try {
			const { blob, method, masked, marker } = await take({
				...capture,
				highlight: highlight(),
				signal: captureAbort.signal,
			});
			const marked: readonly Shape[] = marker
				? [{ type: "rect", x1: marker.x, y1: marker.y, x2: marker.x + marker.width, y2: marker.y + marker.height }]
				: [];
			// Without the drawing, the plain capture is still worth sending.
			const shown = marked.length > 0 ? await render(blob, marked).catch(() => null) : null;
			if (isClosed() || run !== captureRun) {
				return;
			}
			original = blob;
			shapes = shown ? marked : [];
			shotInfo = { method, masked };
			show(shown ?? blob);
			shotStatus.textContent = "";
			onChange();
		} catch (error) {
			if (isClosed() || run !== captureRun) {
				return;
			}
			shotBox.checked = false;
			shotStatus.textContent = captureMessage(error, t);
		} finally {
			if (run === captureRun) {
				capturing = false;
			}
			if (!isClosed() && !panel.contains(activeElementOf(root))) {
				shotBox.focus(); // the UI was hidden during the grab, or Retake disappeared with the old preview
			}
		}
	}

	// The dialog is hidden while the editor is open: nothing else can change the shot or close the dialog meanwhile.
	async function annotate(): Promise<void> {
		shotStatus.textContent = "";
		root.hidden = true;
		editing = new AbortController();
		const { signal } = editing;
		try {
			const { editScreenshot } = await editor();
			// Annotate is only shown with a shot, so original is set here.
			const result = await editScreenshot({ t, ui, original: original as Blob, shapes, signal });
			if (result) {
				shapes = result.shapes;
				show(result.blob);
				onChange();
			}
		} catch (error) {
			// The previous image and shapes are kept.
			shotStatus.textContent = error instanceof CaptureTooLargeError ? t("errorCaptureTooLarge") : t("errorAnnotate");
		} finally {
			root.hidden = false;
			annotateButton.focus();
		}
	}

	annotateButton.addEventListener("click", annotate);
	shotBox.addEventListener("change", () => {
		if (shotBox.checked) {
			takeShot();
		} else {
			dropShot();
			shotStatus.textContent = "";
		}
	});
	retakeButton.addEventListener("click", takeShot);
	removeButton.addEventListener("click", () => {
		dropShot();
		shotBox.checked = false;
		shotStatus.textContent = "";
		shotBox.focus();
	});

	return {
		get blob() {
			return shot;
		},
		get info() {
			return shotInfo;
		},
		get capturing() {
			return capturing;
		},
		drop: dropShot,
	};
}
