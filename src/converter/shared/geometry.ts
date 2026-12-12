import { isRecord, requireNumber } from "./model.js";
import type { Geometry, Point } from "./model.js";

/** Round a numeric style value, rounding ties to the closest even integer. */
export function round(value: number): number {
  const lower = Math.floor(value);
  return value - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(value);
}

/** Keep a numeric value within the given limits. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Normalizes degrees into `[0, 360)` and avoids `-0` or `360` from tiny negative floats. */
export function normalizeDegrees(degrees: number): number {
  const normalized = ((degrees % 360) + 360) % 360;
  return normalized === 0 || normalized >= 360 ? 0 : normalized;
}

/** Converts degrees to normalized radians in `[0, 2π)`. */
export function degreesToRadians(degrees: number): number {
  const normalized = normalizeDegrees(degrees);
  return normalized === 0 ? 0 : normalized * (Math.PI / 180);
}

/** Converts radians to normalized degrees in `[0, 360)`. */
export function radiansToDegrees(radians: number): number {
  return normalizeDegrees(radians * (180 / Math.PI));
}

/** Validates an `[x, y]` numeric coordinate tuple. */
export function pair(value: unknown, field: string): Point {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new TypeError(`${field}: expected an [x, y] pair`);
  }
  return [
    requireNumber(value[0], field),
    requireNumber(value[1], field),
  ];
}

/** Parses an `{ x, y }` object into a `[x, y]` tuple, returning undefined if absent. */
export function parseCoordinate(
  value: unknown,
  field: string,
): Point | undefined {
  if (!isRecord(value)) return undefined;
  if (value.x === undefined || value.y === undefined) return undefined;
  return [
    requireNumber(value.x, `${field}.x`),
    requireNumber(value.y, `${field}.y`),
  ];
}

/** Rotates a 2D point clockwise around `center` by `radians`. */
export function rotatePoint(
  [
    px,
    py,
  ]: Point,
  [
    cx,
    cy,
  ]: Point,
  radians: number,
): Point {
  if (radians === 0) {
    return [
      px,
      py,
    ];
  }
  const dx = px - cx;
  const dy = py - cy;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return [
    cx + dx * cos - dy * sin,
    cy + dx * sin + dy * cos,
  ];
}

/** Find the extrema of a nonempty array of path coordinates. */
export function bounds(points: Point[]) {
  let x = Infinity;
  let y = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [
    px,
    py,
  ] of points) {
    x = Math.min(x, px);
    y = Math.min(y, py);
    right = Math.max(right, px);
    bottom = Math.max(bottom, py);
  }
  return { x, y, right, bottom };
}

/** Interpolates a point along a polyline by arc-length ratio in `[0, 1]`. */
export function pointAlongPath(path: Point[], ratio: number): Point {
  const first = path[0];
  if (!first) {
    return [
      0,
      0,
    ];
  }
  if (path.length === 1) return first;

  const lengths: number[] = [];
  let total = 0;
  for (let index = 0; index < path.length - 1; index += 1) {
    const start = path[index]!;
    const end = path[index + 1]!;
    const segment = Math.hypot(end[0] - start[0], end[1] - start[1]);
    lengths.push(segment);
    total += segment;
  }
  if (total === 0) return first;

  let remaining = clamp(ratio, 0, 1) * total;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index]!;
    if (remaining <= length || index === lengths.length - 1) {
      const start = path[index]!;
      const end = path[index + 1]!;
      const t = length === 0 ? 0 : remaining / length;
      return [
        start[0] + (end[0] - start[0]) * t,
        start[1] + (end[1] - start[1]) * t,
      ];
    }
    remaining -= length;
  }
  return path.at(-1) ?? first;
}

/**
 * Transforms a child's local bounding box and angle inside a (possibly rotated)
 * parent container into canvas coordinates. Exact inverse of `toLocalTransform`.
 */
export function toCanvasTransform(local: Geometry, parent: Geometry): Geometry {
  const parentAngleRad = degreesToRadians(parent.angle);
  let x = parent.x + local.x;
  let y = parent.y + local.y;
  if (parentAngleRad !== 0) {
    const childCenter: Point = [
      x + local.width / 2,
      y + local.height / 2,
    ];
    const parentCenter: Point = [
      parent.x + parent.width / 2,
      parent.y + parent.height / 2,
    ];
    const rotated = rotatePoint(childCenter, parentCenter, parentAngleRad);
    x = rotated[0] - local.width / 2;
    y = rotated[1] - local.height / 2;
  }
  return {
    x,
    y,
    width: local.width,
    height: local.height,
    angle: normalizeDegrees(parent.angle + local.angle),
  };
}

/**
 * Transforms a child's canvas bounding box and angle into a (possibly rotated)
 * parent container's local frame. Exact inverse of `toCanvasTransform`.
 */
export function toLocalTransform(canvas: Geometry, parent: Geometry): Geometry {
  const parentAngleRad = degreesToRadians(parent.angle);
  let x = canvas.x - parent.x;
  let y = canvas.y - parent.y;
  if (parentAngleRad !== 0) {
    const childCenter: Point = [
      canvas.x + canvas.width / 2,
      canvas.y + canvas.height / 2,
    ];
    const parentCenter: Point = [
      parent.x + parent.width / 2,
      parent.y + parent.height / 2,
    ];
    const unrotated = rotatePoint(childCenter, parentCenter, -parentAngleRad);
    x = unrotated[0] - canvas.width / 2 - parent.x;
    y = unrotated[1] - canvas.height / 2 - parent.y;
  }
  return {
    x,
    y,
    width: canvas.width,
    height: canvas.height,
    angle: normalizeDegrees(canvas.angle - parent.angle),
  };
}

/** Asserts that bounding-box coordinates of a converted item are finite numbers. */
export function assertFiniteBox(item: {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}): void {
  if (
    ![
      item.x,
      item.y,
      item.width,
      item.height,
    ].every(Number.isFinite)
  ) {
    throw new Error(`${item.id}: converted coordinates must be finite`);
  }
}
