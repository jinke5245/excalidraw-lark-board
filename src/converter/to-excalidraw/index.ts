import { assertFiniteBox } from "../shared/geometry.js";
import { describe, extractRawNodes, fractionalIndex } from "../shared/model.js";
import type {
  ExcalidrawElement,
  ExcalidrawFile,
  ExcalidrawScene,
  FromLarkOptions,
  LoadedImage,
} from "../shared/model.js";
import { buildConnector } from "./connector.js";
import {
  buildCompositeShapeElements,
  buildImageElements,
  buildPaintElements,
  buildSectionElements,
  buildStickyNoteElements,
  buildSvgElements,
  buildTextShapeElements,
} from "./elements.js";
import type { BindableTarget, ExportContext } from "./elements.js";
import { buildNodeHierarchy } from "./hierarchy.js";
import type { RawNode, ResolvedTransform } from "./hierarchy.js";

type EmittedSlot =
  | { kind: "elements"; elements: ExcalidrawElement[] }
  | { kind: "connector"; node: RawNode; transform: ResolvedTransform };

/**
 * Convert Feishu Board v1 raw whiteboard nodes JSON into an Excalidraw v2 scene.
 * Supports online image loading via `options.loadImage` and offline conversion without Feishu.
 */
export async function convertFromLark(
  input: unknown,
  options: FromLarkOptions = {},
): Promise<{ scene: ExcalidrawScene; warnings: string[] }> {
  const rawList = extractRawNodes(input);
  const warnings: string[] = [];
  const usedIds = new Set<string>();
  const { childrenByParent, containers, resolveTransform } = buildNodeHierarchy(
    rawList,
    usedIds,
    warnings,
  );

  const slots: EmittedSlot[] = [];
  const targets = new Map<string, BindableTarget>();
  const files: Record<string, ExcalidrawFile> = {};
  const ctx: ExportContext = {
    usedIds,
    containers,
    targets,
    files,
    warnings,
    ...(options.loadImage ? { loadImage: options.loadImage } : {}),
    imageCache: new Map<string, Promise<LoadedImage>>(),
  };

  async function visit(node: RawNode): Promise<void> {
    const transform = resolveTransform(node);
    const children = childrenByParent.get(node.id) ?? [];

    switch (node.type) {
      case "connector":
        slots.push({ kind: "connector", node, transform });
        break;
      case "group":
        break;
      case "section":
        slots.push({
          kind: "elements",
          elements: buildSectionElements(node, transform, ctx),
        });
        break;
      case "composite_shape":
        slots.push({
          kind: "elements",
          elements: buildCompositeShapeElements(node, transform, ctx),
        });
        break;
      case "text_shape":
        slots.push({
          kind: "elements",
          elements: buildTextShapeElements(node, transform, ctx),
        });
        break;
      case "sticky_note":
        slots.push({
          kind: "elements",
          elements: buildStickyNoteElements(node, transform, ctx),
        });
        break;
      case "paint": {
        const emitted = buildPaintElements(node, transform, ctx);
        if (emitted.length > 0)
          slots.push({ kind: "elements", elements: emitted });
        break;
      }
      case "svg": {
        const emitted = buildSvgElements(node, transform, ctx);
        if (emitted.length > 0)
          slots.push({ kind: "elements", elements: emitted });
        break;
      }
      case "image": {
        const emitted = await buildImageElements(node, transform, ctx);
        if (emitted.length > 0)
          slots.push({ kind: "elements", elements: emitted });
        break;
      }
      default:
        warnings.push(
          `${node.id}: skipped unsupported node type ${describe(node.type)}`,
        );
        break;
    }

    // Always visit child nodes so convertible children under skipped or non-container nodes are never silently dropped.
    for (const child of children) {
      await visit(child);
    }
  }

  for (const root of childrenByParent.get(null) ?? []) {
    await visit(root);
  }

  const elements: ExcalidrawElement[] = [];
  for (const slot of slots) {
    if (slot.kind === "elements") {
      elements.push(...slot.elements);
    } else {
      elements.push(
        ...buildConnector(
          slot.node,
          slot.transform,
          targets,
          usedIds,
          warnings,
        ),
      );
    }
  }

  for (const [
    position,
    element,
  ] of elements.entries()) {
    element.index = fractionalIndex(position);
    assertFiniteBox(element);
  }

  const scene: ExcalidrawScene = {
    type: "excalidraw",
    version: 2,
    source: "lark-excalidraw",
    elements,
    appState: {
      gridSize: 20,
      gridStep: 5,
      gridModeEnabled: false,
      viewBackgroundColor: "#ffffff",
      currentItemRoughness: 0,
    },
    files,
  };
  return { scene, warnings };
}
