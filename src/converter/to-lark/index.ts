import {
  assertFiniteBox,
  bounds,
  clamp,
  round,
  toLocalTransform,
} from "../shared/geometry.js";
import { DEFAULT_STROKE_COLOR, hexColor } from "../shared/mappings.js";
import { embeddedImage } from "../shared/media.js";
import type { RasterAsset } from "../shared/media.js";
import {
  PREFIXES,
  SHAPES,
  SVG_NODE_PREFIX,
  describe,
  hasKey,
  isConnector,
  isRecord,
  readLarkCustomData,
  requireNumber,
} from "../shared/model.js";
import type {
  BaseNode,
  BoardNode,
  BoardText,
  NodeStyle,
  SupportedElement,
} from "../shared/model.js";
import { canvasPath, connectorNode } from "./connector.js";
import type { BoundLabel } from "./connector.js";
import { elementOpacity, geometry, nodeStyle, nodeText } from "./elements.js";
import { indexSections, sectionCardMeta } from "./sections.js";

/** Inputs for raster image collection during conversion. */
export type ConversionOptions = {
  /** Receives image bytes keyed by the corresponding Feishu node ID. */
  assets?: Map<string, RasterAsset>;
};

/**
 * Convert Excalidraw v2 scene JSON into a Feishu create-nodes payload.
 * Use `options.assets` to collect native raster bytes without contacting Feishu.
 */
export async function convert(
  scene: unknown,
  { assets }: ConversionOptions = {},
): Promise<{ payload: { nodes: BoardNode[] }; warnings: string[] }> {
  if (
    !isRecord(scene) ||
    scene.type !== "excalidraw" ||
    scene.version !== 2 ||
    !Array.isArray(scene.elements)
  ) {
    throw new Error("expected an Excalidraw v2 scene with an elements array");
  }

  const warnings: string[] = [];
  const elements = new Map<string, SupportedElement>();
  const seen = new Set<string>();
  for (const element of scene.elements as unknown[]) {
    if (!isRecord(element) || typeof element.id !== "string" || !element.id) {
      throw new Error("every element must have a nonempty string id");
    }
    const { id, type } = element;
    if (seen.has(id)) throw new Error(`duplicate element id: ${id}`);
    seen.add(id);
    if (element.isDeleted) continue;
    if (!hasKey(PREFIXES, type)) {
      warnings.push(
        `${id}: skipped unsupported element type ${describe(type)}`,
      );
      continue;
    }
    elements.set(id, { ...element, id, type });
  }

  const labels = new Map<string, BoundLabel>();
  const boundLabels = new Set<string>();
  const svgTexts = new Map<string, BoardText>();
  for (const element of elements.values()) {
    if (element.type !== "text") continue;

    // Pair standalone SVG text tagged via customData.lark.svgTextFor.
    const lark = readLarkCustomData(element);
    if (lark?.svgTextFor && !svgTexts.has(lark.svgTextFor)) {
      const targetSvg = elements.get(lark.svgTextFor);
      if (targetSvg && targetSvg.type === "image") {
        svgTexts.set(targetSvg.id, nodeText(element, true));
        boundLabels.add(element.id);
        continue;
      }
    }

    if (typeof element.containerId !== "string") continue;
    const container = elements.get(element.containerId);
    if (
      container &&
      !labels.has(container.id) &&
      !sectionCardMeta(container) &&
      (hasKey(SHAPES, container.type) ||
        isConnector(container.type) ||
        container.type === "stickynote")
    ) {
      const labelPos =
        element.labelPosition == null
          ? undefined
          : requireNumber(element.labelPosition, "labelPosition");
      labels.set(container.id, {
        text: nodeText(element, true),
        ...(labelPos !== undefined ? { labelPosition: labelPos } : {}),
      });
      boundLabels.add(element.id);
    }
  }

  const ordered = [...elements.values()];
  const { sections, consumedIds, findParentSection, emitSections } =
    indexSections(ordered);

  const nodes: BoardNode[] = [];
  emitSections(nodes, warnings);

  const connectors: { element: SupportedElement; base: BaseNode }[] = [];
  const shapes = new Map<string, BaseNode>(
    Array.from(
      sections,
      ([
        sourceId,
        entry,
      ]) => [
        sourceId,
        entry.canvas,
      ],
    ),
  );

  for (const [
    offset,
    element,
  ] of ordered.entries()) {
    const { id, type } = element;
    if (
      boundLabels.has(id) ||
      consumedIds.has(id) ||
      sections.has(id) ||
      type === "frame"
    ) {
      continue;
    }
    const index = offset + 1;
    const base: BaseNode = {
      id: `${PREFIXES[type]}1:${index}`,
      z_index: index,
      ...geometry(element),
    };
    const lockedField = element.locked === true ? { locked: true } : {};
    const label = labels.get(id);

    if (isConnector(type)) {
      connectors.push({ element, base });
      continue;
    }

    let node: BoardNode;
    if (type === "text") {
      node = {
        ...base,
        ...lockedField,
        type: "text_shape",
        text: nodeText(element),
      };
    } else if (type === "image") {
      const media = embeddedImage(scene, element);
      if (media.kind === "svg") {
        const opacity = elementOpacity(element);
        const svgStyle: NodeStyle = {};
        if (media.hFlip) svgStyle.h_flip = true;
        if (media.vFlip) svgStyle.v_flip = true;
        if (opacity < 100) svgStyle.fill_opacity = opacity;
        const lark = readLarkCustomData(element);
        const svgMeta =
          lark?.svg && lark.svg.fileId === element.fileId
            ? lark.svg
            : undefined;
        const svgText = svgTexts.get(id);
        node = {
          ...base,
          ...lockedField,
          id: `${SVG_NODE_PREFIX}1:${index}`,
          type: "svg",
          svg: {
            svg_code: media.svgCode,
            ...(svgMeta?.key !== undefined ? { key: svgMeta.key } : {}),
            ...(svgMeta?.type !== undefined ? { type: svgMeta.type } : {}),
          },
          ...(Object.keys(svgStyle).length > 0 ? { style: svgStyle } : {}),
          ...(svgText ? { text: svgText } : {}),
        };
      } else {
        if (!assets) {
          throw new Error(`${id}: image nodes need a Feishu target URL`);
        }
        assets.set(base.id, media.asset);
        node = {
          ...base,
          ...lockedField,
          type: "image",
          image: {},
          style: { border_style: "none" },
        };
      }
    } else if (type === "stickynote") {
      // shortcut: use Feishu's yellow preset, add a color mapping when more themes are needed.
      node = {
        ...base,
        ...lockedField,
        type: "sticky_note",
        sticky_note: { show_author_info: false },
        style: {
          fill_color: "#fef1ce",
          fill_opacity: 100,
          fill_color_type: 0,
          theme_fill_color_code: 0,
        },
        ...(label ? { text: label.text } : {}),
      };
    } else if (type === "freedraw") {
      const points = canvasPath(element, base, 1);
      const { x, y, right, bottom } = bounds(points);
      const width = clamp(
        round(
          requireNumber(
            element.strokeWidth === undefined ? 2 : element.strokeWidth,
            "strokeWidth",
          ),
        ),
        1,
        23,
      );
      node = {
        ...base,
        ...lockedField,
        x,
        y,
        width: Math.max(1, right - x),
        height: Math.max(1, bottom - y),
        angle: 0,
        type: "paint",
        paint: {
          type: "marker",
          width,
          color: hexColor(element.strokeColor) ?? DEFAULT_STROKE_COLOR,
          lines: points.map(
            ([
              px,
              py,
            ]) => ({ x: px - x, y: py - y }),
          ),
        },
      };
      if (
        (Array.isArray(element.pressures)
          ? element.pressures.length > 0
          : element.pressures) ||
        element.simulatePressure
      ) {
        warnings.push(`${id}: pressure converted to a uniform stroke width`);
      }
    } else {
      const lark = readLarkCustomData(element);
      const shape =
        lark?.shape ??
        (type === "rectangle" && element.roundness
          ? "round_rect"
          : SHAPES[type]);
      node = {
        ...base,
        ...lockedField,
        type: "composite_shape",
        composite_shape: { type: shape },
        style: nodeStyle(element),
        ...(label ? { text: label.text } : {}),
      };
    }

    shapes.set(id, node);
    const parentSection = findParentSection(element);
    if (parentSection) {
      const local = toLocalTransform(node, parentSection.canvas);
      node = {
        ...node,
        parent_id: parentSection.node.id,
        x: local.x,
        y: local.y,
        angle: local.angle,
      };
    }
    nodes.push(node);
  }

  for (const { element, base } of connectors) {
    const node = connectorNode(
      element,
      base,
      shapes,
      labels.get(element.id),
      warnings,
    );
    // shortcut: keep connectors at canvas level so they can span sections, revisit local arrows.
    if (sections.size) node.z_index += elements.size;
    nodes.push(node);
  }

  if (nodes.length < 1 || nodes.length > 3000) {
    throw new Error(
      "expected 1–3000 convertible nodes for a single Feishu request",
    );
  }

  for (const node of nodes) {
    assertFiniteBox(node);
  }
  return { payload: { nodes }, warnings };
}
