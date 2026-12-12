import {
  bounds,
  clamp,
  parseCoordinate,
  pointAlongPath,
  rotatePoint,
} from "../shared/geometry.js";
import { SNAP_POINTS } from "../shared/mappings.js";
import {
  allocateId,
  describe,
  hasKey,
  isRecord,
  optionalNumber,
} from "../shared/model.js";
import type {
  ExcalidrawArrowElement,
  ExcalidrawBinding,
  ExcalidrawElement,
  ExcalidrawLineElement,
  Point,
} from "../shared/model.js";
import { attachBoundElement, baseFields, createBoundText } from "./elements.js";
import type { BindableTarget } from "./elements.js";
import { transformNodeLocalPoint, transformParentPoint } from "./hierarchy.js";
import type { RawNode, ResolvedTransform } from "./hierarchy.js";
import { mapArrowhead, resolveNodeStyle, resolveText } from "./style.js";

function resolveConnectorEndpoint(
  node: RawNode,
  side: "start" | "end",
  port: unknown,
  legacyObject: unknown,
  transform: ResolvedTransform,
  fallbackPoint: Point,
  targets: Map<string, BindableTarget>,
  warnings: string[],
): {
  point: Point;
  binding: ExcalidrawBinding | null;
  target?: BindableTarget;
} {
  const attached =
    isRecord(port) && isRecord(port.attached_object)
      ? port.attached_object
      : isRecord(legacyObject)
        ? legacyObject
        : undefined;

  if (attached && typeof attached.id === "string" && attached.id.length > 0) {
    const target = targets.get(attached.id);
    if (target) {
      const snap: Point = hasKey(SNAP_POINTS, attached.snap_to)
        ? SNAP_POINTS[attached.snap_to]!
        : [
            0.5,
            0.5,
          ];
      const pos = isRecord(attached.position)
        ? parseCoordinate(attached.position, `${node.id}.${side}.position`)
        : undefined;
      const fixedPoint: Point = pos
        ? [
            clamp(pos[0], 0, 1),
            clamp(pos[1], 0, 1),
          ]
        : snap;
      const localAnchor: Point = [
        target.x + fixedPoint[0] * target.width,
        target.y + fixedPoint[1] * target.height,
      ];
      const center: Point = [
        target.x + target.width / 2,
        target.y + target.height / 2,
      ];
      const anchor = rotatePoint(localAnchor, center, target.angleRad);
      return {
        point: anchor,
        binding: {
          elementId: target.element.id,
          focus: 0,
          gap: 1,
          fixedPoint,
        },
        target,
      };
    }
    warnings.push(
      `${node.id}: ${side} binding target ${describe(attached.id)} unavailable; kept a free endpoint`,
    );
  }

  const explicitPos = isRecord(port)
    ? parseCoordinate(port.position, `${node.id}.${side}.position`)
    : undefined;
  return {
    point: explicitPos
      ? transformParentPoint(explicitPos, transform)
      : fallbackPoint,
    binding: null,
  };
}

/** Builds an Excalidraw `line` or `arrow` (plus optional caption text) from a Feishu `connector`. */
export function buildConnector(
  node: RawNode,
  transform: ResolvedTransform,
  targets: Map<string, BindableTarget>,
  usedIds: Set<string>,
  warnings: string[],
): ExcalidrawElement[] {
  const connector = isRecord(node.connector) ? node.connector : undefined;
  if (!connector) {
    warnings.push(`${node.id}: skipped connector without connector details`);
    return [];
  }

  const startPort = isRecord(connector.start) ? connector.start : undefined;
  const endPort = isRecord(connector.end) ? connector.end : undefined;
  const startArrowhead = mapArrowhead(
    startPort?.arrow_style,
    node.id,
    warnings,
  );
  const endArrowhead = mapArrowhead(endPort?.arrow_style, node.id, warnings);

  const start = resolveConnectorEndpoint(
    node,
    "start",
    startPort,
    connector.start_object,
    transform,
    transformNodeLocalPoint(
      [
        0,
        0,
      ],
      transform,
    ),
    targets,
    warnings,
  );
  const end = resolveConnectorEndpoint(
    node,
    "end",
    endPort,
    connector.end_object,
    transform,
    transformNodeLocalPoint(
      [
        transform.width,
        transform.height,
      ],
      transform,
    ),
    targets,
    warnings,
  );

  const turningPoints: Point[] = [];
  if (Array.isArray(connector.turning_points)) {
    for (const [
      index,
      point,
    ] of (connector.turning_points as unknown[]).entries()) {
      const parsed = parseCoordinate(
        point,
        `${node.id}.turning_points[${index}]`,
      );
      if (parsed) {
        turningPoints.push(transformNodeLocalPoint(parsed, transform));
      }
    }
  }

  const path: Point[] = [
    start.point,
    ...turningPoints,
    end.point,
  ];
  const origin = path[0]!;
  const relativePoints: Point[] = path.map(
    ([
      px,
      py,
    ]) => [
      px - origin[0],
      py - origin[1],
    ],
  );
  const box = bounds(path);
  const width = box.right - box.x;
  const height = box.bottom - box.y;

  const captionData =
    isRecord(connector.captions) && Array.isArray(connector.captions.data)
      ? (connector.captions.data as unknown[])
          .map((item) => resolveText(item, true))
          .find((item) => item !== undefined && item.text.length > 0)
      : undefined;

  const style = resolveNodeStyle(node.style, { allowFill: false });
  const shape = connector.shape;
  const isArrow =
    startArrowhead !== null ||
    endArrowhead !== null ||
    start.binding !== null ||
    end.binding !== null ||
    captionData !== undefined;

  const id = allocateId(node.id, usedIds);
  const common = baseFields(
    id,
    { x: origin[0], y: origin[1], width, height, angle: 0 },
    {
      frameId: transform.frameId,
      groupIds: transform.groupIds,
      locked: Boolean(node.locked),
      roundness: shape === "curve" ? { type: 2 } : null,
      strokeColor: style.strokeColor,
      backgroundColor: "transparent",
      strokeWidth: style.strokeWidth,
      strokeStyle: style.strokeStyle,
      opacity: style.opacity,
    },
  );

  if (!isArrow) {
    const first = relativePoints[0]!;
    const last = relativePoints.at(-1)!;
    const polygon =
      relativePoints.length >= 4 &&
      first[0] === last[0] &&
      first[1] === last[1];
    const line: ExcalidrawLineElement = {
      ...common,
      type: "line",
      points: relativePoints,
      lastCommittedPoint: null,
      polygon,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: null,
    };
    return [line];
  }

  const arrow: ExcalidrawArrowElement = {
    ...common,
    type: "arrow",
    points: relativePoints,
    lastCommittedPoint: null,
    elbowed: shape === "right_angled_polyline",
    startBinding: start.binding,
    endBinding: end.binding,
    startArrowhead,
    endArrowhead,
  };
  if (start.target) {
    attachBoundElement(start.target.element, { id, type: "arrow" });
  }
  if (end.target) {
    attachBoundElement(end.target.element, { id, type: "arrow" });
  }

  const emitted: ExcalidrawElement[] = [arrow];
  if (captionData) {
    const captionPosition = clamp(
      optionalNumber(
        connector.caption_position,
        `${node.id}.connector.caption_position`,
        0.5,
      ),
      0,
      1,
    );
    const anchor = pointAlongPath(path, captionPosition);
    emitted.push(
      createBoundText(arrow, captionData, usedIds, {
        anchorCenter: anchor,
        labelPosition: captionPosition,
      }),
    );
  }
  return emitted;
}
