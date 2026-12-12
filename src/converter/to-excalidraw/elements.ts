import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  bounds,
  clamp,
  degreesToRadians,
  parseCoordinate,
  rotatePoint,
} from "../shared/geometry.js";
import {
  DEFAULT_STICKY_FILL,
  DEFAULT_STROKE_COLOR,
  DIAMOND_SHAPES,
  ROUND_RECT_SHAPES,
  SECTION_TITLE_COLOR,
  hexColor,
} from "../shared/mappings.js";
import {
  detectImageMime,
  ensureSvgXmlns,
  isValidSvgMarkup,
} from "../shared/media.js";
import {
  allocateId,
  describe,
  deterministicInt,
  isRecord,
  optionalNumber,
} from "../shared/model.js";
import type {
  ExcalidrawBaseElement,
  ExcalidrawElement,
  ExcalidrawFile,
  ExcalidrawFrameElement,
  ExcalidrawFreedrawElement,
  ExcalidrawImageElement,
  ExcalidrawShapeElement,
  ExcalidrawStickyNoteElement,
  ExcalidrawTextElement,
  ImageLoader,
  LarkCustomData,
  LoadedImage,
  Point,
} from "../shared/model.js";
import { transformNodeLocalPoint } from "./hierarchy.js";
import type { ContainerMeta, RawNode, ResolvedTransform } from "./hierarchy.js";
import {
  estimateTextBox,
  hasRoundedCorners,
  resolveNodeStyle,
  resolveText,
} from "./style.js";
import type { ResolvedText } from "./style.js";

export const UPDATED_TIMESTAMP = 1;
export const DEFAULT_FONT_FAMILY = 5;
export const DEFAULT_LINE_HEIGHT = 1.25;

/** Emitted Excalidraw target available for connector endpoint attachment. */
export type BindableTarget = {
  element: ExcalidrawElement;
  x: number;
  y: number;
  width: number;
  height: number;
  angleRad: number;
};

/** Shared mutable context passed to per-node builders during export. */
export type ExportContext = {
  usedIds: Set<string>;
  containers: Map<string, ContainerMeta>;
  targets: Map<string, BindableTarget>;
  files: Record<string, ExcalidrawFile>;
  warnings: string[];
  loadImage?: ImageLoader;
  imageCache: Map<string, Promise<LoadedImage>>;
};

export function baseFields(
  id: string,
  geometry: {
    x: number;
    y: number;
    width: number;
    height: number;
    angle: number;
  },
  context: {
    frameId: string | null;
    groupIds: string[];
    locked: boolean;
    link?: string | null;
    roundness?: { type: 2 | 3 } | null;
    roughness?: number;
    strokeColor: string;
    backgroundColor: string;
    strokeWidth: number;
    strokeStyle: "solid" | "dashed" | "dotted";
    opacity: number;
    lark?: LarkCustomData;
  },
): Omit<ExcalidrawBaseElement, "type"> {
  return {
    id,
    x: geometry.x,
    y: geometry.y,
    width: geometry.width,
    height: geometry.height,
    angle: geometry.angle,
    strokeColor: context.strokeColor,
    backgroundColor: context.backgroundColor,
    fillStyle: "solid",
    strokeWidth: context.strokeWidth,
    strokeStyle: context.strokeStyle,
    roughness: context.roughness ?? 0,
    opacity: context.opacity,
    groupIds: [...context.groupIds],
    frameId: context.frameId,
    index: "",
    roundness: context.roundness ?? null,
    seed: deterministicInt(`seed:${id}`),
    version: 1,
    versionNonce: deterministicInt(`version:${id}`),
    isDeleted: false,
    boundElements: null,
    updated: UPDATED_TIMESTAMP,
    link: context.link ?? null,
    locked: context.locked,
    ...(context.lark ? { customData: { lark: context.lark } } : {}),
  };
}

export function attachBoundElement(
  target: ExcalidrawElement,
  entry: { id: string; type: "text" | "arrow" },
): void {
  const existing = target.boundElements ?? [];
  if (
    existing.some((item) => item.id === entry.id && item.type === entry.type)
  ) {
    return;
  }
  target.boundElements = [
    ...existing,
    entry,
  ];
}

export function registerTarget(
  targets: Map<string, BindableTarget>,
  nodeId: string,
  element: ExcalidrawElement,
  angleRad: number,
): void {
  targets.set(nodeId, {
    element,
    x: element.x,
    y: element.y,
    width: element.width,
    height: element.height,
    angleRad,
  });
}

export function createBoundText(
  container: ExcalidrawElement,
  textData: ResolvedText,
  usedIds: Set<string>,
  options: {
    anchorCenter?: Point;
    baseFontSize?: number;
    labelPosition?: number;
  } = {},
): ExcalidrawTextElement {
  const textId = allocateId(`${container.id}:text`, usedIds);
  const maxWidth =
    options.anchorCenter === undefined && container.width > 16
      ? Math.max(textData.fontSize, container.width - 16)
      : undefined;
  const { width, height } = estimateTextBox(
    textData.text,
    textData.fontSize,
    maxWidth,
  );
  let x: number;
  let y: number;
  if (options.anchorCenter) {
    x = options.anchorCenter[0] - width / 2;
    y = options.anchorCenter[1] - height / 2;
  } else {
    x =
      textData.textAlign === "left"
        ? container.x + 8
        : textData.textAlign === "right"
          ? container.x + container.width - width - 8
          : container.x + (container.width - width) / 2;
    y =
      textData.verticalAlign === "top"
        ? container.y + 8
        : textData.verticalAlign === "bottom"
          ? container.y + container.height - height - 8
          : container.y + (container.height - height) / 2;
  }
  const element: ExcalidrawTextElement = {
    ...baseFields(
      textId,
      { x, y, width, height, angle: container.angle },
      {
        frameId: container.frameId,
        groupIds: container.groupIds,
        locked: container.locked,
        link: textData.link,
        strokeColor: textData.textColor,
        backgroundColor: "transparent",
        strokeWidth: 2,
        strokeStyle: "solid",
        opacity: container.opacity,
      },
    ),
    type: "text",
    text: textData.text,
    originalText: textData.text,
    fontSize: textData.fontSize,
    fontFamily: DEFAULT_FONT_FAMILY,
    textAlign: textData.textAlign,
    verticalAlign: textData.verticalAlign,
    containerId: container.id,
    autoResize: true,
    lineHeight: DEFAULT_LINE_HEIGHT,
    ...(options.baseFontSize !== undefined
      ? { baseFontSize: options.baseFontSize }
      : {}),
    ...(options.labelPosition !== undefined
      ? { labelPosition: options.labelPosition }
      : {}),
  };
  attachBoundElement(container, { id: textId, type: "text" });
  return element;
}

export function buildSectionElements(
  node: RawNode,
  transform: ResolvedTransform,
  ctx: ExportContext,
): ExcalidrawElement[] {
  const container = ctx.containers.get(node.id);
  if (!container || container.kind === "group") {
    throw new Error(`internal error: missing section metadata for ${node.id}`);
  }
  const { visual } = container;
  const angleRad = degreesToRadians(transform.angleDeg);
  const width = Math.max(1, transform.width);
  const height = Math.max(1, transform.height);

  if (container.kind === "card") {
    const id = allocateId(node.id, ctx.usedIds);
    const cardGroupId = container.groupId;
    const cardGroupIds = [
      cardGroupId,
      ...transform.groupIds,
    ];
    const card: ExcalidrawShapeElement = {
      ...baseFields(
        id,
        { x: transform.x, y: transform.y, width, height, angle: angleRad },
        {
          frameId: transform.frameId,
          groupIds: cardGroupIds,
          locked: Boolean(node.locked),
          roundness: visual.rounded ? { type: 3 } : null,
          strokeColor: visual.style.strokeColor,
          backgroundColor: visual.style.backgroundColor,
          strokeWidth: visual.style.strokeWidth,
          strokeStyle: visual.style.strokeStyle,
          opacity: visual.style.opacity,
          lark: {
            section: {
              groupId: cardGroupId,
              ...(visual.title.length > 0 ? { title: visual.title } : {}),
            },
          },
        },
      ),
      type: "rectangle",
    };
    registerTarget(ctx.targets, node.id, card, angleRad);
    const emitted: ExcalidrawElement[] = [card];
    if (visual.title.length > 0) {
      const titleBox = estimateTextBox(visual.title, 14);
      const titleId = allocateId(`${id}:title`, ctx.usedIds);
      const unrotatedCenter: Point = [
        card.x + titleBox.width / 2,
        card.y - 4 - titleBox.height / 2,
      ];
      const cardCenter: Point = [
        card.x + card.width / 2,
        card.y + card.height / 2,
      ];
      const titleCenter = rotatePoint(unrotatedCenter, cardCenter, angleRad);
      const titleElement: ExcalidrawTextElement = {
        ...baseFields(
          titleId,
          {
            x: titleCenter[0] - titleBox.width / 2,
            y: titleCenter[1] - titleBox.height / 2,
            width: titleBox.width,
            height: titleBox.height,
            angle: angleRad,
          },
          {
            frameId: transform.frameId,
            groupIds: cardGroupIds,
            locked: Boolean(node.locked),
            strokeColor: SECTION_TITLE_COLOR,
            backgroundColor: "transparent",
            strokeWidth: 2,
            strokeStyle: "solid",
            opacity: visual.style.opacity,
            lark: { sectionTitleFor: id },
          },
        ),
        type: "text",
        text: visual.title,
        originalText: visual.title,
        fontSize: 14,
        fontFamily: DEFAULT_FONT_FAMILY,
        textAlign: "left",
        verticalAlign: "top",
        containerId: null,
        autoResize: true,
        lineHeight: DEFAULT_LINE_HEIGHT,
      };
      emitted.push(titleElement);
    }
    return emitted;
  }

  const id = container.elementId;
  const frame: ExcalidrawFrameElement = {
    ...baseFields(
      id,
      { x: transform.x, y: transform.y, width, height, angle: angleRad },
      {
        frameId: transform.frameId,
        groupIds: transform.groupIds,
        locked: Boolean(node.locked),
        strokeColor: visual.style.strokeColor,
        backgroundColor: visual.style.backgroundColor,
        strokeWidth: visual.style.strokeWidth,
        strokeStyle: visual.style.strokeStyle,
        opacity: visual.style.opacity,
      },
    ),
    type: "frame",
    name: visual.title,
  };
  registerTarget(ctx.targets, node.id, frame, angleRad);
  const emitted: ExcalidrawElement[] = [frame];
  if (visual.hasFill) {
    const bgId = allocateId(`${id}:bg`, ctx.usedIds);
    const backdrop: ExcalidrawShapeElement = {
      ...baseFields(
        bgId,
        { x: frame.x, y: frame.y, width, height, angle: angleRad },
        {
          frameId: id,
          groupIds: transform.groupIds,
          locked: Boolean(node.locked),
          roundness: visual.rounded ? { type: 3 } : null,
          strokeColor: "transparent",
          backgroundColor: visual.style.backgroundColor,
          strokeWidth: 1,
          strokeStyle: "solid",
          opacity: visual.style.opacity,
          lark: { sectionBackdrop: true },
        },
      ),
      type: "rectangle",
    };
    emitted.push(backdrop);
  }
  return emitted;
}

export function buildCompositeShapeElements(
  node: RawNode,
  transform: ResolvedTransform,
  ctx: ExportContext,
): ExcalidrawElement[] {
  const shapeType =
    isRecord(node.composite_shape) &&
    typeof node.composite_shape.type === "string"
      ? node.composite_shape.type
      : "rect";
  let excalidrawType: "rectangle" | "ellipse" | "diamond" = "rectangle";
  let roundness: { type: 3 } | null = null;
  let preserveShape: string | undefined;
  if (shapeType === "rect") {
    excalidrawType = "rectangle";
    if (hasRoundedCorners(node.style)) roundness = { type: 3 };
  } else if (ROUND_RECT_SHAPES.has(shapeType)) {
    excalidrawType = "rectangle";
    roundness = { type: 3 };
    if (shapeType !== "round_rect") preserveShape = shapeType;
  } else if (shapeType === "ellipse") {
    excalidrawType = "ellipse";
  } else if (DIAMOND_SHAPES.has(shapeType)) {
    excalidrawType = "diamond";
    if (shapeType !== "diamond") preserveShape = shapeType;
  } else {
    preserveShape = shapeType;
    ctx.warnings.push(
      `${node.id}: composite_shape ${describe(shapeType)} approximated as rectangle`,
    );
  }

  const style = resolveNodeStyle(node.style);
  const textData = resolveText(node.text, true);
  const id = allocateId(node.id, ctx.usedIds);
  const angleRad = degreesToRadians(transform.angleDeg);
  const shape: ExcalidrawShapeElement = {
    ...baseFields(
      id,
      {
        x: transform.x,
        y: transform.y,
        width: Math.max(1, transform.width),
        height: Math.max(1, transform.height),
        angle: angleRad,
      },
      {
        frameId: transform.frameId,
        groupIds: transform.groupIds,
        locked: Boolean(node.locked),
        roundness,
        strokeColor: style.strokeColor,
        backgroundColor: style.backgroundColor,
        strokeWidth: style.strokeWidth,
        strokeStyle: style.strokeStyle,
        opacity: style.opacity,
        ...(preserveShape ? { lark: { shape: preserveShape } } : {}),
      },
    ),
    type: excalidrawType,
  };
  registerTarget(ctx.targets, node.id, shape, angleRad);
  const emitted: ExcalidrawElement[] = [shape];
  if (textData && textData.text.length > 0) {
    emitted.push(createBoundText(shape, textData, ctx.usedIds));
  }
  return emitted;
}

export function buildTextShapeElements(
  node: RawNode,
  transform: ResolvedTransform,
  ctx: ExportContext,
): ExcalidrawElement[] {
  const textData = resolveText(node.text, false) ?? {
    text: "",
    fontSize: 20,
    textAlign: "left" as const,
    verticalAlign: "top" as const,
    textColor: DEFAULT_STROKE_COLOR,
    link: null,
  };
  const estimated = estimateTextBox(textData.text, textData.fontSize);
  const width = Math.max(
    1,
    transform.width > 0 ? transform.width : estimated.width,
  );
  const height = Math.max(
    1,
    transform.height > 0 ? transform.height : estimated.height,
  );
  const id = allocateId(node.id, ctx.usedIds);
  const angleRad = degreesToRadians(transform.angleDeg);
  const textElement: ExcalidrawTextElement = {
    ...baseFields(
      id,
      { x: transform.x, y: transform.y, width, height, angle: angleRad },
      {
        frameId: transform.frameId,
        groupIds: transform.groupIds,
        locked: Boolean(node.locked),
        link: textData.link,
        strokeColor: textData.textColor,
        backgroundColor: "transparent",
        strokeWidth: 2,
        strokeStyle: "solid",
        opacity: 100,
      },
    ),
    type: "text",
    text: textData.text,
    originalText: textData.text,
    fontSize: textData.fontSize,
    fontFamily: DEFAULT_FONT_FAMILY,
    textAlign: textData.textAlign,
    verticalAlign: textData.verticalAlign,
    containerId: null,
    autoResize: true,
    lineHeight: DEFAULT_LINE_HEIGHT,
  };
  registerTarget(ctx.targets, node.id, textElement, angleRad);
  return [textElement];
}

export function buildStickyNoteElements(
  node: RawNode,
  transform: ResolvedTransform,
  ctx: ExportContext,
): ExcalidrawElement[] {
  const style = resolveNodeStyle(node.style, {
    defaultFill: DEFAULT_STICKY_FILL,
  });
  const textData = resolveText(node.text, true);
  const id = allocateId(node.id, ctx.usedIds);
  const angleRad = degreesToRadians(transform.angleDeg);
  const width = Math.max(1, transform.width);
  const height = Math.max(1, transform.height);
  const note: ExcalidrawStickyNoteElement = {
    ...baseFields(
      id,
      { x: transform.x, y: transform.y, width, height, angle: angleRad },
      {
        frameId: transform.frameId,
        groupIds: transform.groupIds,
        locked: Boolean(node.locked),
        strokeColor: style.strokeColor,
        backgroundColor: style.backgroundColor,
        strokeWidth: style.strokeWidth,
        strokeStyle: style.strokeStyle,
        opacity: style.opacity,
      },
    ),
    type: "stickynote",
    baseHeight: height,
  };
  registerTarget(ctx.targets, node.id, note, angleRad);
  const emitted: ExcalidrawElement[] = [note];
  if (textData && textData.text.length > 0) {
    emitted.push(
      createBoundText(note, textData, ctx.usedIds, {
        baseFontSize: textData.fontSize,
      }),
    );
  }
  return emitted;
}

export function buildPaintElements(
  node: RawNode,
  transform: ResolvedTransform,
  ctx: ExportContext,
): ExcalidrawElement[] {
  const paint = isRecord(node.paint) ? node.paint : undefined;
  const rawLines =
    paint && Array.isArray(paint.lines) ? (paint.lines as unknown[]) : [];
  const localPoints: Point[] = [];
  for (const [
    index,
    item,
  ] of rawLines.entries()) {
    const parsed = parseCoordinate(item, `${node.id}.paint.lines[${index}]`);
    if (parsed) localPoints.push(parsed);
  }
  if (localPoints.length === 0) {
    ctx.warnings.push(`${node.id}: skipped paint node with no stroke points`);
    return [];
  }

  // Transform stroke vertices through node + ancestor rotation into canvas space.
  const canvasPoints = localPoints.map((pt) =>
    transformNodeLocalPoint(pt, transform),
  );
  const origin = canvasPoints[0]!;
  const box = bounds(canvasPoints);
  const strokeColor = hexColor(paint?.color) ?? DEFAULT_STROKE_COLOR;
  const strokeWidth = clamp(
    optionalNumber(paint?.width, `${node.id}.paint.width`, 2),
    1,
    23,
  );
  const opacity = paint?.type === "highlight" ? 50 : 100;
  const id = allocateId(node.id, ctx.usedIds);
  const freedraw: ExcalidrawFreedrawElement = {
    ...baseFields(
      id,
      {
        x: origin[0],
        y: origin[1],
        width: box.right - box.x,
        height: box.bottom - box.y,
        angle: 0,
      },
      {
        frameId: transform.frameId,
        groupIds: transform.groupIds,
        locked: Boolean(node.locked),
        strokeColor,
        backgroundColor: "transparent",
        strokeWidth,
        strokeStyle: "solid",
        opacity,
      },
    ),
    type: "freedraw",
    points: canvasPoints.map(
      ([
        px,
        py,
      ]) => [
        px - origin[0],
        py - origin[1],
      ],
    ),
    pressures: [],
    simulatePressure: false,
    lastCommittedPoint: null,
  };
  return [freedraw];
}

export function buildSvgElements(
  node: RawNode,
  transform: ResolvedTransform,
  ctx: ExportContext,
): ExcalidrawElement[] {
  const rawSvg =
    isRecord(node.svg) && typeof node.svg.svg_code === "string"
      ? node.svg.svg_code.trim()
      : "";
  if (!rawSvg) {
    ctx.warnings.push(`${node.id}: skipped svg node without svg_code`);
    return [];
  }
  if (!isValidSvgMarkup(rawSvg)) {
    ctx.warnings.push(`${node.id}: skipped svg node with invalid SVG markup`);
    return [];
  }
  const svgCode = ensureSvgXmlns(rawSvg);
  const buffer = Buffer.from(svgCode, "utf8");
  const fileId = createHash("sha1").update(buffer).digest("hex");
  if (!Object.hasOwn(ctx.files, fileId)) {
    ctx.files[fileId] = {
      id: fileId,
      mimeType: "image/svg+xml",
      created: UPDATED_TIMESTAMP,
      dataURL: `data:image/svg+xml;base64,${buffer.toString("base64")}`,
    };
  }

  const rawStyle = isRecord(node.style) ? node.style : undefined;
  const hFlip = rawStyle?.h_flip === true;
  const vFlip = rawStyle?.v_flip === true;
  const opacity = clamp(
    Math.round(
      optionalNumber(
        rawStyle?.fill_opacity,
        `${node.id}.style.fill_opacity`,
        100,
      ),
    ),
    0,
    100,
  );
  const svgObj = isRecord(node.svg) ? node.svg : undefined;
  const svgKey =
    typeof svgObj?.key === "string" && svgObj.key.length > 0
      ? svgObj.key
      : undefined;
  const svgType =
    typeof svgObj?.type === "number" &&
    Number.isInteger(svgObj.type) &&
    svgObj.type > 0
      ? svgObj.type
      : undefined;
  const svgLark: LarkCustomData | undefined =
    svgKey !== undefined || svgType !== undefined
      ? {
          svg: {
            ...(svgKey !== undefined ? { key: svgKey } : {}),
            ...(svgType !== undefined ? { type: svgType } : {}),
            fileId,
          },
        }
      : undefined;

  const textData = resolveText(node.text, true);
  const hasLabel = textData !== undefined && textData.text.length > 0;
  const id = allocateId(node.id, ctx.usedIds);
  const angleRad = degreesToRadians(transform.angleDeg);
  const svgGroupIds = hasLabel
    ? [
        `svg:${id}`,
        ...transform.groupIds,
      ]
    : transform.groupIds;
  const svgElement: ExcalidrawImageElement = {
    ...baseFields(
      id,
      {
        x: transform.x,
        y: transform.y,
        width: Math.max(1, transform.width),
        height: Math.max(1, transform.height),
        angle: angleRad,
      },
      {
        frameId: transform.frameId,
        groupIds: svgGroupIds,
        locked: Boolean(node.locked),
        strokeColor: "transparent",
        backgroundColor: "transparent",
        strokeWidth: 2,
        strokeStyle: "solid",
        opacity,
        ...(svgLark ? { lark: svgLark } : {}),
      },
    ),
    type: "image",
    fileId,
    scale: [
      hFlip ? -1 : 1,
      vFlip ? -1 : 1,
    ],
    crop: null,
    status: "saved",
  };
  registerTarget(ctx.targets, node.id, svgElement, angleRad);

  const emitted: ExcalidrawElement[] = [svgElement];
  if (hasLabel && textData) {
    // Excalidraw's editor does not support image elements as bound text containers;
    // emit a grouped standalone text tagged via customData.lark.svgTextFor for round-trip.
    const textId = allocateId(`${id}:text`, ctx.usedIds);
    const maxWidth =
      svgElement.width > 16
        ? Math.max(textData.fontSize, svgElement.width - 16)
        : undefined;
    const textBox = estimateTextBox(textData.text, textData.fontSize, maxWidth);
    const labelElement: ExcalidrawTextElement = {
      ...baseFields(
        textId,
        {
          x: svgElement.x + (svgElement.width - textBox.width) / 2,
          y: svgElement.y + (svgElement.height - textBox.height) / 2,
          width: textBox.width,
          height: textBox.height,
          angle: angleRad,
        },
        {
          frameId: svgElement.frameId,
          groupIds: svgGroupIds,
          locked: svgElement.locked,
          link: textData.link,
          strokeColor: textData.textColor,
          backgroundColor: "transparent",
          strokeWidth: 2,
          strokeStyle: "solid",
          opacity: svgElement.opacity,
          lark: { svgTextFor: id },
        },
      ),
      type: "text",
      text: textData.text,
      originalText: textData.text,
      fontSize: textData.fontSize,
      fontFamily: DEFAULT_FONT_FAMILY,
      textAlign: textData.textAlign,
      verticalAlign: textData.verticalAlign,
      containerId: null,
      autoResize: true,
      lineHeight: DEFAULT_LINE_HEIGHT,
    };
    emitted.push(labelElement);
  }
  return emitted;
}

export async function buildImageElements(
  node: RawNode,
  transform: ResolvedTransform,
  ctx: ExportContext,
): Promise<ExcalidrawElement[]> {
  const token =
    isRecord(node.image) && typeof node.image.token === "string"
      ? node.image.token
      : "";
  if (!token) {
    ctx.warnings.push(`${node.id}: skipped image node without media token`);
    return [];
  }
  if (!ctx.loadImage) {
    ctx.warnings.push(
      `${node.id}: skipped image node (offline mode cannot download Feishu media ${describe(token)})`,
    );
    return [];
  }

  let pending = ctx.imageCache.get(token);
  if (!pending) {
    pending = ctx.loadImage(token, node.id);
    ctx.imageCache.set(token, pending);
  }
  const loaded = await pending;
  const mimeType = detectImageMime(loaded.data, loaded.contentType);
  if (!mimeType) {
    ctx.warnings.push(
      `${node.id}: skipped image node with unrecognized image format`,
    );
    return [];
  }
  const fileId = createHash("sha1").update(loaded.data).digest("hex");
  if (!Object.hasOwn(ctx.files, fileId)) {
    ctx.files[fileId] = {
      id: fileId,
      mimeType,
      created: UPDATED_TIMESTAMP,
      dataURL: `data:${mimeType};base64,${loaded.data.toString("base64")}`,
    };
  }

  const id = allocateId(node.id, ctx.usedIds);
  const angleRad = degreesToRadians(transform.angleDeg);
  const imageElement: ExcalidrawImageElement = {
    ...baseFields(
      id,
      {
        x: transform.x,
        y: transform.y,
        width: Math.max(1, transform.width),
        height: Math.max(1, transform.height),
        angle: angleRad,
      },
      {
        frameId: transform.frameId,
        groupIds: transform.groupIds,
        locked: Boolean(node.locked),
        strokeColor: "transparent",
        backgroundColor: "transparent",
        strokeWidth: 2,
        strokeStyle: "solid",
        opacity: 100,
      },
    ),
    type: "image",
    fileId,
    scale: [
      1,
      1,
    ],
    crop: null,
    status: "saved",
  };
  registerTarget(ctx.targets, node.id, imageElement, angleRad);
  return [imageElement];
}
