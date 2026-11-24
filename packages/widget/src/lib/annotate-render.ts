/* Burns annotations into a screenshot without the editor (spec 5.2): used for the rectangle placed around the picked
 * element right after the capture. Loaded on demand; drawn exactly as the editor draws its shapes. */

import { drawShapes } from "./annotate-draw.js";
import type { Shape } from "./annotate-shapes.js";
import { encodeJpeg } from "./jpeg.js";

/** The original screenshot with the shapes drawn on it (in its native pixels), as a JPEG. */
export async function renderShapes(original: Blob, shapes: readonly Shape[]): Promise<Blob> {
	const bitmap = await createImageBitmap(original);
	const canvas = document.createElement("canvas");
	canvas.width = bitmap.width;
	canvas.height = bitmap.height;
	try {
		// A 2D context is always available on a new canvas.
		const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
		ctx.drawImage(bitmap, 0, 0);
		drawShapes(ctx, shapes, bitmap.width, bitmap.height);
		return await encodeJpeg(canvas);
	} finally {
		bitmap.close();
		canvas.width = 0; // releases the pixel buffer at once
		canvas.height = 0;
	}
}
