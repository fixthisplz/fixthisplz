/* Helpers shared by the annotation shape types (spec 5.2, annotation). Pure, in the image's native pixels. */

/** A point in the image's native pixels. */
export interface Point {
	x: number;
	y: number;
}

/** A box in the image's native pixels. */
export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

// Default colour of the annotations, and of shapes kept from a session that had no colour choice.
export const ANNOTATION_COLOR = "#e0161b";

/** Colour a shape is drawn in. */
export const colorOf = (shape: { type: string; color?: string }): string => shape.color ?? ANNOTATION_COLOR;

// Size presets, as factors of the default line width and font size (both proportional to the image).
export const SIZES = { small: 0.6, medium: 1, large: 1.8 };
/** A size preset: a key of SIZES. */
export type Size = keyof typeof SIZES;
// Default size, and that of shapes kept from a session that had no size choice.
export const DEFAULT_SIZE: Size = "medium";

/** Size preset of a shape whose size is its line width (rectangle, arrow, pen). */
export const sizeOf = (shape: { type: string; size?: Size }): Size => shape.size ?? DEFAULT_SIZE;

/** withSize() of the SHAPES table for the shapes whose size is their line width: the size is stored as its key. */
export const withStrokeSize = <S extends { type: string; size?: Size }>(shape: S, size: Size): S =>
	sizeOf(shape) === size ? shape : { ...shape, size };

export const within = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/** Rectangle of a two-point shape whatever the drag direction. */
export function normalizeRect({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }): Box {
	return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}

/** True when (x, y) lies in box enlarged by margin (shrunk when margin is negative). */
export function inBox(box: Box, x: number, y: number, margin: number): boolean {
	return (
		x >= box.x - margin && x <= box.x + box.width + margin && y >= box.y - margin && y <= box.y + box.height + margin
	);
}

/** Distance from (x, y) to the segment a-b ({x, y} points). */
export function distanceToSegment(x: number, y: number, a: Point, b: Point): number {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const lengthSq = dx * dx + dy * dy;
	const t = lengthSq === 0 ? 0 : within(((x - a.x) * dx + (y - a.y) * dy) / lengthSq, 0, 1);
	return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
}

/** A corner handle: the corner (x, y) and the opposite corner (ox, oy) that stays put when it is dragged. */
export interface CornerHandle extends Point {
	ox: number;
	oy: number;
}

/**
 * The 4 corners of box, each with the opposite corner (ox, oy) that stays put when it is dragged: the handles of
 * the shapes resized by scaling (pen, text).
 */
export function boxHandles({ x, y, width, height }: Box): CornerHandle[] {
	const corners = [
		[x, y],
		[x + width, y],
		[x + width, y + height],
		[x, y + height],
	] as const;
	return corners.map(([cx, cy], i) => {
		const [ox, oy] = corners[(i + 2) % 4] as (typeof corners)[number]; // (i + 2) % 4 is a corner index
		return { x: cx, y: cy, ox, oy };
	});
}
