import {
  degreesToRadians,
  normalizeDegrees,
  rotatePoint,
  toCanvasTransform,
} from "../shared/geometry.js";
import {
  allocateId,
  describe,
  isRecord,
  optionalNumber,
} from "../shared/model.js";
import type { InputRecord, Point } from "../shared/model.js";
import { classifySection } from "./style.js";
import type { SectionVisual } from "./style.js";

/** Validated raw Feishu node retaining its original input order. */
export type RawNode = InputRecord & {
  id: string;
  type: string;
  order: number;
  zIndex: number;
};

/** Discriminated container metadata replacing parallel section/group lookup tables. */
export type ContainerMeta =
  | { kind: "frame"; elementId: string; visual: SectionVisual }
  | { kind: "card"; groupId: string; visual: SectionVisual }
  | { kind: "group"; groupId: string };

/** Resolved canvas transform and parent frame context for a Feishu node. */
export type ResolvedTransform = {
  x: number;
  y: number;
  width: number;
  height: number;
  angleDeg: number;
  parentX: number;
  parentY: number;
  parentCenter: Point;
  parentAngleRad: number;
  frameId: string | null;
  groupIds: string[];
};

/** Transforms a point in the parent container's unrotated frame into canvas coordinates. */
export function transformParentPoint(
  localInParent: Point,
  transform: ResolvedTransform,
): Point {
  const translated: Point = [
    transform.parentX + localInParent[0],
    transform.parentY + localInParent[1],
  ];
  return rotatePoint(
    translated,
    transform.parentCenter,
    transform.parentAngleRad,
  );
}

/** Transforms a point relative to a node's own `(0, 0)` into canvas coordinates. */
export function transformNodeLocalPoint(
  localInNode: Point,
  transform: ResolvedTransform,
): Point {
  const unrotated: Point = [
    transform.x + localInNode[0],
    transform.y + localInNode[1],
  ];
  const center: Point = [
    transform.x + transform.width / 2,
    transform.y + transform.height / 2,
  ];
  return rotatePoint(unrotated, center, degreesToRadians(transform.angleDeg));
}

export type NodeHierarchy = {
  childrenByParent: Map<string | null, RawNode[]>;
  containers: Map<string, ContainerMeta>;
  resolveTransform: (node: RawNode) => ResolvedTransform;
};

/**
 * Validates raw Feishu nodes, breaks missing/cyclic `parent_id` chains with
 * warnings, validates and sorts sibling `z_index` order, classifies container
 * sections/groups, and provides cached parent-to-canvas transform resolution.
 */
export function buildNodeHierarchy(
  rawList: unknown[],
  usedIds: Set<string>,
  warnings: string[],
): NodeHierarchy {
  const nodeById = new Map<string, RawNode>();
  const rawNodes: RawNode[] = [];

  for (const [
    order,
    item,
  ] of rawList.entries()) {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      !item.id ||
      typeof item.type !== "string" ||
      !item.type
    ) {
      throw new Error(
        `node at index ${order} must be an object with nonempty string id and type`,
      );
    }
    if (nodeById.has(item.id)) {
      throw new Error(`duplicate node id: ${item.id}`);
    }
    const zIndex = optionalNumber(item.z_index, `${item.id}.z_index`, 0);
    const node: RawNode = {
      ...item,
      id: item.id,
      type: item.type,
      order,
      zIndex,
    };
    nodeById.set(node.id, node);
    rawNodes.push(node);
  }

  const validParent = new Map<string, string | null>();
  for (const node of rawNodes) {
    const parentId =
      typeof node.parent_id === "string" && node.parent_id.length > 0
        ? node.parent_id
        : null;
    if (!parentId) {
      validParent.set(node.id, null);
      continue;
    }
    if (!nodeById.has(parentId)) {
      warnings.push(
        `${node.id}: parent ${describe(parentId)} not found; placed on canvas`,
      );
      validParent.set(node.id, null);
      continue;
    }
    const visited = new Set<string>([node.id]);
    let cursor: string | null = parentId;
    let cyclic = false;
    while (cursor) {
      if (visited.has(cursor)) {
        cyclic = true;
        break;
      }
      visited.add(cursor);
      const ancestor = nodeById.get(cursor);
      cursor =
        ancestor &&
        typeof ancestor.parent_id === "string" &&
        ancestor.parent_id.length > 0
          ? ancestor.parent_id
          : null;
    }
    if (cyclic) {
      warnings.push(
        `${node.id}: cyclic parent reference ${describe(parentId)}; placed on canvas`,
      );
      validParent.set(node.id, null);
    } else {
      validParent.set(node.id, parentId);
    }
  }

  const childrenByParent = new Map<string | null, RawNode[]>();
  for (const node of rawNodes) {
    const parent = validParent.get(node.id) ?? null;
    const list = childrenByParent.get(parent) ?? [];
    list.push(node);
    childrenByParent.set(parent, list);
  }
  for (const siblings of childrenByParent.values()) {
    siblings.sort((left, right) => {
      const zDiff = left.zIndex - right.zIndex;
      return zDiff !== 0 ? zDiff : left.order - right.order;
    });
  }

  const containers = new Map<string, ContainerMeta>();
  for (const node of rawNodes) {
    if (node.type === "section") {
      const visual = classifySection(node);
      if (visual.kind === "frame") {
        containers.set(node.id, {
          kind: "frame",
          elementId: allocateId(node.id, usedIds),
          visual,
        });
      } else {
        containers.set(node.id, {
          kind: "card",
          groupId: `section:${node.id}`,
          visual,
        });
      }
    } else if (node.type === "group") {
      containers.set(node.id, {
        kind: "group",
        groupId: `group:${node.id}`,
      });
    }
  }

  const transforms = new Map<string, ResolvedTransform>();
  function resolveTransform(node: RawNode): ResolvedTransform {
    const cached = transforms.get(node.id);
    if (cached) return cached;

    const localX = optionalNumber(node.x, `${node.id}.x`, 0);
    const localY = optionalNumber(node.y, `${node.id}.y`, 0);
    const width = Math.max(
      0,
      optionalNumber(node.width, `${node.id}.width`, 0),
    );
    const height = Math.max(
      0,
      optionalNumber(node.height, `${node.id}.height`, 0),
    );
    const localAngle = optionalNumber(node.angle, `${node.id}.angle`, 0);

    const parentId = validParent.get(node.id) ?? null;
    if (!parentId) {
      const resolved: ResolvedTransform = {
        x: localX,
        y: localY,
        width,
        height,
        angleDeg: normalizeDegrees(localAngle),
        parentX: 0,
        parentY: 0,
        parentCenter: [
          0,
          0,
        ],
        parentAngleRad: 0,
        frameId: null,
        groupIds: [],
      };
      transforms.set(node.id, resolved);
      return resolved;
    }

    const parentNode = nodeById.get(parentId);
    if (!parentNode) {
      throw new Error(`internal error: missing validated parent ${parentId}`);
    }
    const parent = resolveTransform(parentNode);
    const parentBox = {
      x: parent.x,
      y: parent.y,
      width: parent.width,
      height: parent.height,
      angle: parent.angleDeg,
    };
    const canvas = toCanvasTransform(
      { x: localX, y: localY, width, height, angle: localAngle },
      parentBox,
    );

    const parentContainer = containers.get(parentNode.id);
    const frameId =
      parentContainer?.kind === "frame"
        ? parentContainer.elementId
        : parent.frameId;
    const groupIds =
      parentContainer?.kind === "group" || parentContainer?.kind === "card"
        ? [
            parentContainer.groupId,
            ...parent.groupIds,
          ]
        : [...parent.groupIds];

    const resolved: ResolvedTransform = {
      x: canvas.x,
      y: canvas.y,
      width,
      height,
      angleDeg: canvas.angle,
      parentX: parent.x,
      parentY: parent.y,
      parentCenter: [
        parent.x + parent.width / 2,
        parent.y + parent.height / 2,
      ],
      parentAngleRad: degreesToRadians(parent.angleDeg),
      frameId,
      groupIds,
    };
    transforms.set(node.id, resolved);
    return resolved;
  }

  return { childrenByParent, containers, resolveTransform };
}
