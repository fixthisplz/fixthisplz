/* Editing of the screenshot annotations (spec 5.2, annotation): the SHAPES table, the single place where each type
 * says how it is created, drawn, bounded, hit, moved and resized; the dispatchers built on it; the undo history.
 * Pure: shapes are plain objects in the image's native pixels; nothing is mutated.
 *
 * Contract of a SHAPES[type] entry:
 *   colored                    whether the shape takes the palette colour (shape.color)
 *   withSize(shape, size, image)   shape at a size preset (SIZES), the same object when that changes nothing; image is
 *                              { width, height, measure } (see makeText)
 *   create(p, color, size), extend(shape, q, step)   drawing by dragging from p, step being the pen's smallest step
 *   isTiny(shape, min)         whether a shape just drawn is too small to be meant
 *   (text is typed in a field instead: it has none of these three)
 *   draw(ctx, shape)           paints it; ctx.lineWidth is already its line width (lineWidthFor)
 *   bounds(shape)              { x, y, width, height }
 *   translate(shape, dx, dy)   moved, unbounded
 *   hits(shape, x, y, slop)    whether a press at (x, y) grabs it
 *   handles(shape)             the points that resize it, each { x, y, ... } as moveHandle() needs
 *   moveHandle(shape, handle, x, y, width, height)   resized with handle dragged to (x, y), inside the width x height image */

import {
	ARROW,
	type ArrowShape,
	MASK,
	type MaskShape,
	type PointHandle,
	RECT,
	type RectShape,
} from "./annotate-boxes.js";
import { type Box, type CornerHandle, colorOf, type Point, type Size, within } from "./annotate-common.js";
import { PEN, type PenShape } from "./annotate-pen.js";
import { TEXT, type TextShape } from "./annotate-text.js";

/** Any annotation. */
export type Shape = RectShape | MaskShape | ArrowShape | PenShape | TextShape;
/** A shape drawn by dragging: any type but text. */
export type DrawnShape = Exclude<Shape, TextShape>;
/** A type of shape drawn by dragging. */
export type DrawType = DrawnShape["type"];
/** A point that resizes a shape. */
export type Handle = PointHandle | CornerHandle;

/** Returns the width of text drawn in a CSS font (canvas measureText). */
export type Measure = (text: string, font: string) => number;

/** The image the shapes are on, and the text measure of makeText. */
export interface ImageInfo {
	width: number;
	height: number;
	measure: Measure;
}

/** The 2D context calls the shapes draw with. */
export type DrawContext = CanvasRenderingContext2D;

/** A SHAPES entry (see the contract above). */
export interface ShapeType<S extends Shape, H extends Handle> {
	colored: boolean;
	withSize(shape: S, size: Size, image: ImageInfo): S;
	draw(ctx: DrawContext, shape: S): void;
	bounds(shape: S): Box;
	translate(shape: S, dx: number, dy: number): S;
	hits(shape: S, x: number, y: number, slop: number): boolean;
	handles(shape: S): H[];
	moveHandle(shape: S, handle: H, x: number, y: number, width: number, height: number): S;
}

/** A SHAPES entry of a type drawn by dragging. */
export interface DrawnShapeType<S extends DrawnShape, H extends Handle> extends ShapeType<S, H> {
	create(p: Point, color: string, size: Size): S;
	extend(shape: S, q: Point, step: number): S;
	isTiny(shape: S, min: number): boolean;
}

export const SHAPES: {
	rect: DrawnShapeType<RectShape, PointHandle>;
	arrow: DrawnShapeType<ArrowShape, PointHandle>;
	pen: DrawnShapeType<PenShape, CornerHandle>;
	text: ShapeType<TextShape, CornerHandle>;
	mask: DrawnShapeType<MaskShape, PointHandle>;
} = { rect: RECT, arrow: ARROW, pen: PEN, text: TEXT, mask: MASK };

// Each shape is only ever handed to the entry of its own type, which TypeScript cannot follow through the union.
const typeOf = (shape: Shape): ShapeType<Shape, Handle> => SHAPES[shape.type] as ShapeType<Shape, Handle>;

/** The entry of a type drawn by dragging (same reason as typeOf). */
export const drawnTypeOf = (type: DrawType): DrawnShapeType<DrawnShape, Handle> =>
	SHAPES[type] as DrawnShapeType<DrawnShape, Handle>;

/** Handles of a shape (its corners, or the 2 ends of an arrow). */
export const handles = (shape: Shape): Handle[] => typeOf(shape).handles(shape);

/** Box around a shape. */
export const shapeBounds = (shape: Shape): Box => typeOf(shape).bounds(shape);

/** True for an accidental shape just drawn, smaller than min (native px). */
export const isTiny = (shape: DrawnShape, min: number): boolean => drawnTypeOf(shape.type).isTiny(shape, min);

/** Index of the topmost shape under (x, y) within slop (native px), or -1. */
export function hitTest(shapes: readonly Shape[], x: number, y: number, slop: number): number {
	return shapes.findLastIndex((shape) => typeOf(shape).hits(shape, x, y, slop));
}

/** Handle of shape within radius (native px) of (x, y), or null. */
export function handleAt(shape: Shape, x: number, y: number, radius: number): Handle | null {
	return handles(shape).find((handle) => Math.hypot(handle.x - x, handle.y - y) <= radius) ?? null;
}

/** shape moved by (dx, dy), stopped at the edges of the width x height image. */
export function moveShape<S extends Shape>(shape: S, dx: number, dy: number, width: number, height: number): S {
	const box = shapeBounds(shape);
	const mx = within(dx, -box.x, width - box.x - box.width);
	const my = within(dy, -box.y, height - box.y - box.height);
	return typeOf(shape).translate(shape, mx, my) as S; // translate keeps the type of the shape
}

/** shape with handle dragged to (x, y), a point inside the width x height image: the opposite corner or end stays put. */
export const moveHandle = <S extends Shape>(
	shape: S,
	handle: Handle,
	x: number,
	y: number,
	width: number,
	height: number,
): S => typeOf(shape).moveHandle(shape, handle, x, y, width, height) as S; // moveHandle keeps the type of the shape

/** shapes with the one at index in color; the same list when that changes nothing (same colour, hidden area). */
export function recolor(shapes: readonly Shape[], index: number, color: string): readonly Shape[] {
	const shape = shapes[index] as Shape; // index is the selected shape
	// Only the colored types (every type but the hidden area) get a colour.
	return !typeOf(shape).colored || colorOf(shape) === color
		? shapes
		: replaceShape(shapes, index, { ...shape, color } as Shape);
}

/**
 * shapes with the one at index at size (a SIZES key); the same list when that changes nothing (same size, hidden
 * area). image: { width, height, measure }, the image size and the text measure of makeText.
 */
export function setSize(shapes: readonly Shape[], index: number, size: Size, image: ImageInfo): readonly Shape[] {
	const shape = shapes[index] as Shape; // index is the selected shape
	const sized = typeOf(shape).withSize(shape, size, image);
	return sized === shape ? shapes : replaceShape(shapes, index, sized);
}

/** shapes with the one at index replaced by shape. */
export function replaceShape(shapes: readonly Shape[], index: number, shape: Shape): Shape[] {
	return shapes.map((current, i) => (i === index ? shape : current));
}

/** shapes without the one at index. */
export function deleteShape(shapes: readonly Shape[], index: number): Shape[] {
	return shapes.filter((_, i) => i !== index);
}

/** Undo history: the current shapes and every earlier state, oldest first. */
export interface History {
	shapes: readonly Shape[];
	past: ReadonlyArray<readonly Shape[]>;
}

/** Undo history of an editing session. Shapes kept from an earlier session can be undone one by one, as if just drawn. */
export function startHistory(shapes: readonly Shape[]): History {
	return { shapes, past: shapes.map((_, i) => shapes.slice(0, i)) };
}

/** history after one action (add, move, resize, recolour, size change, edit, delete, clear) that left shapes. */
export function record(history: History, shapes: readonly Shape[]): History {
	return { shapes, past: [...history.past, history.shapes] };
}

/** history with its last action undone. history.past is not empty. */
export function undo(history: History): History {
	return { shapes: history.past.at(-1) as readonly Shape[], past: history.past.slice(0, -1) }; // past is not empty
}
