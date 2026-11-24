/* The pen annotation type (spec 5.2, annotation): a freehand stroke { type: 'pen', color, size?, points: [{x, y}, ...] } in
 * the image's native pixels, drawn smoothly through the recorded points. Pure; follows the contract of the SHAPES
 * table (annotate-shapes.js). */

import {
	type Box,
	boxHandles,
	type CornerHandle,
	colorOf,
	distanceToSegment,
	type Point,
	type Size,
	withStrokeSize,
} from "./annotate-common.js";
import type { DrawnShapeType } from "./annotate-shapes.js";

/** A freehand stroke: at least one point. */
export interface PenShape {
	type: "pen";
	color?: string;
	size?: Size;
	points: Point[];
}

/** A 2D context call: [method, ...arguments]. */
export type PathCommand = ["moveTo" | "lineTo", number, number] | ["quadraticCurveTo", number, number, number, number];

const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

// A stroke always has its first point (create() records it).
const first = (points: readonly Point[]): Point => points[0] as Point;
const last = (points: readonly Point[]): Point => points.at(-1) as Point;

/** Smallest box holding points. */
function pointsBounds(points: readonly Point[]): Box {
	const xs = points.map((p) => p.x);
	const ys = points.map((p) => p.y);
	const x = Math.min(...xs);
	const y = Math.min(...ys);
	return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * Canvas path commands of a smooth stroke through points: quadratic curves from midpoint to midpoint, each bent by
 * the recorded point between them, so the polyline's corners are rounded off.
 * @returns [method, ...arguments] calls of a 2D context.
 */
export function smoothPath(points: readonly Point[]): PathCommand[] {
	const commands: PathCommand[] = [["moveTo", first(points).x, first(points).y]];
	for (let i = 1; i < points.length - 1; i += 1) {
		const point = points[i] as Point; // i is within points
		const end = midpoint(point, points[i + 1] as Point);
		commands.push(["quadraticCurveTo", point.x, point.y, end.x, end.y]);
	}
	const end = last(points);
	commands.push(["lineTo", end.x, end.y]);
	return commands;
}

/** Scale factor taking a coordinate from handle to target, the opposite one staying put; 1 along a flat side. */
const factor = (from: number, origin: number, target: number): number =>
	from === origin ? 1 : (target - origin) / (from - origin);

export const PEN: DrawnShapeType<PenShape, CornerHandle> = {
	colored: true,
	withSize: withStrokeSize,
	create: (p, color, size) => ({ type: "pen", color, size, points: [{ x: p.x, y: p.y }] }),
	// Points closer than step to the previous one add nothing but weight and jitter.
	extend(shape, q, step) {
		const end = last(shape.points);
		return Math.hypot(q.x - end.x, q.y - end.y) < step
			? shape
			: { ...shape, points: [...shape.points, { x: q.x, y: q.y }] };
	},
	bounds: (shape) => pointsBounds(shape.points),
	translate: (shape, dx, dy) => ({ ...shape, points: shape.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }),
	hits(shape, x, y, slop) {
		const { points } = shape;
		return points.length === 1
			? Math.hypot(x - first(points).x, y - first(points).y) <= slop
			: points.slice(1).some((p, i) => distanceToSegment(x, y, points[i] as Point, p) <= slop);
	},
	handles: (shape) => boxHandles(pointsBounds(shape.points)),
	// Scaled from the opposite corner; dragged over it, the stroke is mirrored.
	moveHandle(shape, handle, x, y) {
		const sx = factor(handle.x, handle.ox, x);
		const sy = factor(handle.y, handle.oy, y);
		return {
			...shape,
			points: shape.points.map((p) => ({
				x: handle.ox + (p.x - handle.ox) * sx,
				y: handle.oy + (p.y - handle.oy) * sy,
			})),
		};
	},
	isTiny(shape, min) {
		const { width, height } = pointsBounds(shape.points);
		return Math.max(width, height) < min;
	},
	draw(ctx, shape) {
		ctx.save();
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		ctx.strokeStyle = colorOf(shape);
		ctx.beginPath();
		for (const command of smoothPath(shape.points)) {
			if (command[0] === "quadraticCurveTo") {
				ctx.quadraticCurveTo(command[1], command[2], command[3], command[4]);
			} else {
				ctx[command[0]](command[1], command[2]);
			}
		}
		ctx.stroke();
		ctx.restore();
	},
};
