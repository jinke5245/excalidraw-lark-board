import {
  bounds,
  clamp,
  degreesToRadians,
  pair,
  rotatePoint,
} from "../shared/geometry.js";
import { EXCALIDRAW_TO_FEISHU_ARROWHEAD } from "../shared/mappings.js";
import { describe, isRecord, requireNumber } from "../shared/model.js";
import type {
  BaseNode,
  BoardNode,
  BoardText,
  Connector,
  Point,
  Port,
  SnapSide,
  SourceElement,
  SupportedElement,
} from "../shared/model.js";
import { nodeStyle } from "./elements.js";

/** Bound text plus optional normalized label position along a connector path. */
export type BoundLabel = {
  text: BoardText;
  labelPosition?: number;
};

/** Transform an element path to canvas coordinates using its rotation. */
export function canvasPath(
  element: SourceElement,
  node: BaseNode,
  minimum: number,
): Point[] {
  if (!Array.isArray(element.points) || element.points.length < minimum) {
    throw new Error(
      `${element.id}: points must contain at least ${minimum} [x, y] pairs`,
    );
  }
  const points = element.points.map((point) => pair(point, "points"));
  const { x, y, right, bottom } = bounds(points);
  const center: Point = [
    (x + right) / 2,
    (y + bottom) / 2,
  ];
  if (!Number.isFinite(center[0]) || !Number.isFinite(center[1])) {
    throw new Error(`${element.id}: converted coordinates must be finite`);
  }
  const radians = degreesToRadians(node.angle);
  return points.map((point) => {
    const [
      px,
      py,
    ] = rotatePoint(point, center, radians);
    return [
      node.x + px,
      node.y + py,
    ];
  });
}

function endpoint(
  element: SupportedElement,
  side: "start" | "end",
  point: Point,
  shapes: Map<string, BaseNode>,
  warnings: string[],
): [
  Port,
  Point,
] {
  const arrowhead = element[`${side}Arrowhead`];
  const head =
    arrowhead === undefined
      ? side === "end" && element.type === "arrow"
        ? "arrow"
        : null
      : arrowhead;
  const arrowStyle = EXCALIDRAW_TO_FEISHU_ARROWHEAD.get(head);
  if (arrowStyle === undefined) {
    warnings.push(
      `${element.id}: ${describe(head)} arrowhead approximated as line_arrow`,
    );
  }
  const arrow_style = arrowStyle ?? "line_arrow";
  const binding = element[`${side}Binding`];
  if (binding != null && !isRecord(binding)) {
    throw new Error(`${element.id}: ${side}Binding must be an object or null`);
  }
  if (binding && Object.keys(binding).length > 0) {
    const target = binding.elementId;
    const shape = typeof target === "string" ? shapes.get(target) : undefined;
    if (shape) {
      const { x, y, width, height, angle } = shape;
      const center: Point = [
        x + width / 2,
        y + height / 2,
      ];
      const radians = degreesToRadians(angle);
      const local = rotatePoint(point, center, -radians);
      const [
        u,
        v,
      ] =
        binding.fixedPoint == null
          ? [
              (local[0] - x) / width,
              (local[1] - y) / height,
            ]
          : pair(binding.fixedPoint, "fixedPoint");
      const position = { x: clamp(u, 0, 1), y: clamp(v, 0, 1) };
      // shortcut: use the nearest side as the snap direction, revisit for interior bindings.
      const distances = {
        left: position.x,
        right: 1 - position.x,
        top: position.y,
        bottom: 1 - position.y,
      };
      let snap: SnapSide = "left";
      for (const candidate of [
        "right",
        "top",
        "bottom",
      ] as const) {
        if (distances[candidate] < distances[snap]) snap = candidate;
      }
      const attachment = { id: shape.id, snap_to: snap, position };
      const anchor = rotatePoint(
        [
          x + position.x * width,
          y + position.y * height,
        ],
        center,
        radians,
      );
      return [
        { arrow_style, attached_object: attachment },
        anchor,
      ];
    }
    warnings.push(
      `${element.id}: ${side} binding target ${describe(target)} unavailable; kept a free endpoint`,
    );
  }
  return [
    { arrow_style, position: { x: point[0], y: point[1] } },
    point,
  ];
}

/** Create a Feishu `connector` node from an Excalidraw `line` or `arrow` element. */
export function connectorNode(
  element: SupportedElement,
  node: BaseNode,
  shapes: Map<string, BaseNode>,
  label: BoundLabel | undefined,
  warnings: string[],
): BoardNode {
  const path = canvasPath(element, node, 2);
  const [first] = path;
  let last = path.at(-1);
  if (!first || !last) {
    throw new Error(
      `${element.id}: points must contain at least 2 [x, y] pairs`,
    );
  }
  if (element.type === "line" && element.polygon) {
    if (first[0] !== last[0] || first[1] !== last[1]) {
      path.push(first);
      last = first;
    }
    if (
      element.backgroundColor !== undefined &&
      element.backgroundColor !== "transparent"
    ) {
      warnings.push(`${element.id}: closed polygon fill is not preserved`);
    }
  }
  const [
    start,
    startAnchor,
  ] = endpoint(element, "start", first, shapes, warnings);
  const [
    end,
    endAnchor,
  ] = endpoint(element, "end", last, shapes, warnings);
  path[0] = startAnchor;
  path[path.length - 1] = endAnchor;
  const { x, y, right, bottom } = bounds(path);
  const connector: Connector = {
    shape: path.length > 2 ? "polyline" : "straight",
    start,
    end,
    specified_coordinate: true,
  };
  if (start.attached_object) connector.start_object = start.attached_object;
  if (end.attached_object) connector.end_object = end.attached_object;
  if (path.length > 2) {
    connector.turning_points = path.slice(1, -1).map(
      ([
        px,
        py,
      ]) => ({ x: px - x, y: py - y }),
    );
  }
  if (label) {
    connector.captions = { data: [label.text] };
    // Excalidraw v2 stores labelPosition on the bound text element; fall back
    // to any legacy numeric value on the arrow itself and safely handle null.
    const rawPosition =
      label.labelPosition ??
      (element.labelPosition == null ? 0.5 : element.labelPosition);
    connector.caption_position = clamp(
      requireNumber(rawPosition, "labelPosition"),
      0,
      1,
    );
  }
  return {
    ...node,
    ...(element.locked === true ? { locked: true } : {}),
    x,
    y,
    width: right - x,
    height: bottom - y,
    angle: 0,
    type: "connector",
    connector,
    style: nodeStyle(element),
  };
}
