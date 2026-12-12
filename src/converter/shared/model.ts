import { createHash } from "node:crypto";
import type { Buffer } from "node:buffer";

/** Native Feishu composite-shape names by Excalidraw shape type. */
export const SHAPES = {
  rectangle: "rect",
  ellipse: "ellipse",
  diamond: "diamond",
} as const;

/** Stable Feishu node ID prefixes by converted Excalidraw element type. */
export const PREFIXES = {
  rectangle: "o",
  ellipse: "o",
  diamond: "o",
  arrow: "c",
  line: "c",
  text: "a",
  frame: "t",
  image: "i",
  freedraw: "y",
  stickynote: "w",
} as const;

/** Stable Feishu node ID prefix for converted inline SVG nodes. */
export const SVG_NODE_PREFIX = "p";

/** Object whose fields still need validation at the input boundary. */
export type InputRecord = Record<string, unknown>;
/** Source element with a validated stable identifier. */
export type SourceElement = InputRecord & { id: string };
/** Element type accepted by the native node converter. */
export type ElementType = keyof typeof PREFIXES;
/** Source element selected for native node conversion. */
export type SupportedElement = SourceElement & { type: ElementType };

/** A pair of 2D coordinates. */
export type Point = [
  number,
  number,
];
/** Named 2D coordinates used by Feishu whiteboard payloads. */
export type Coordinate = { x: number; y: number };
/** A canvas bounding box and clockwise rotation in degrees. */
export type Geometry = Coordinate & {
  width: number;
  height: number;
  angle: number;
};
/** Common geometry, ID, and layer for a converted Feishu node. */
export type BaseNode = Geometry & { id: string; z_index: number };

/** Feishu text content and formatting. */
export type BoardText = {
  text: string;
  font_size: number;
  horizontal_align: "left" | "center" | "right";
  vertical_align: "top" | "mid" | "bottom";
  text_color?: string;
  text_color_type?: number;
};

/** Feishu discrete border stroke width names. */
export type FeishuBorderWidth = "extra_narrow" | "narrow" | "medium" | "bold";
/** Feishu discrete border line styles. */
export type FeishuBorderStyle = "none" | "solid" | "dash" | "dot";

/** Shared fill/border visual properties on Feishu whiteboard nodes. */
export type BaseNodeStyle = {
  fill_color?: string;
  fill_color_type?: number;
  fill_opacity?: number;
  theme_fill_color_code?: number;
  border_color_type?: number;
  border_opacity?: number;
  border_width?: FeishuBorderWidth;
  border_style?: FeishuBorderStyle;
};

/** Full visual style for non-section Feishu whiteboard nodes. */
export type NodeStyle = BaseNodeStyle & {
  border_color?: string;
  h_flip?: boolean;
  v_flip?: boolean;
};

/**
 * Style for Feishu `section` nodes.
 * Feishu POST /nodes rejects `border_color` on section nodes (API error 2890002),
 * and container sections do not support horizontal or vertical flips.
 */
export type SectionStyle = BaseNodeStyle & {
  border_color?: never;
  h_flip?: never;
  v_flip?: never;
};

/** Side of a shape to which a connector is attached. */
export type SnapSide = "left" | "right" | "top" | "bottom";
/** Feishu binding to a normalized position inside a node. */
export type Attachment = {
  id: string;
  snap_to: SnapSide;
  position: Coordinate;
};
/** Feishu connector endpoint with arrowhead and position or binding. */
export type Port = {
  arrow_style: string;
  attached_object?: Attachment;
  position?: Coordinate;
};
/** Feishu drawing properties for a converted line or arrow. */
export type Connector = {
  shape: "polyline" | "straight";
  start: Port;
  end: Port;
  specified_coordinate: boolean;
  start_object?: Attachment;
  end_object?: Attachment;
  turning_points?: Coordinate[];
  captions?: { data: BoardText[] };
  caption_position?: number;
};

/** A native node in a Feishu whiteboard create-nodes request. */
export type BoardNode = BaseNode & {
  locked?: boolean;
  type:
    | "section"
    | "text_shape"
    | "image"
    | "svg"
    | "sticky_note"
    | "paint"
    | "composite_shape"
    | "connector";
  parent_id?: string;
  section?: { title: string };
  text?: BoardText;
  image?: { token?: string };
  svg?: { svg_code: string; key?: string; type?: number };
  sticky_note?: { show_author_info: boolean; user_id?: string };
  paint?: { type: "marker"; width: number; color: string; lines: Coordinate[] };
  composite_shape?: {
    type: string;
  };
  connector?: Connector;
  style?: NodeStyle | SectionStyle;
};

/** Excalidraw arrowhead styles emitted by the reverse converter. */
export type ExcalidrawArrowhead =
  | "arrow"
  | "triangle"
  | "triangle_outline"
  | "circle"
  | "circle_outline"
  | "diamond"
  | "diamond_outline"
  | "cardinality_one"
  | "cardinality_many"
  | "cardinality_one_or_many"
  | "cardinality_exactly_one"
  | "cardinality_zero_or_one"
  | "cardinality_zero_or_many"
  | null;

/** Back-reference from a container element to a bound text or arrow element. */
export type ExcalidrawBoundElement = {
  id: string;
  type: "text" | "arrow";
};

/** Arrow endpoint binding targeting a container element. */
export type ExcalidrawBinding = {
  elementId: string;
  focus: number;
  gap: number;
  fixedPoint: Point;
};

/**
 * Single source of truth for Feishu round-trip metadata stored under
 * `element.customData.lark`. Shared by both `to-excalidraw` and `to-lark`.
 */
export interface LarkCustomData {
  svg?: {
    key?: string;
    type?: number;
    fileId: string;
  };
  shape?: string;
  section?: {
    groupId: string;
    title?: string;
  };
  sectionBackdrop?: true;
  sectionTitleFor?: string;
  svgTextFor?: string;
}

/** Common fields shared by all emitted Excalidraw v2 elements. */
export interface ExcalidrawBaseElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: "solid";
  strokeWidth: number;
  strokeStyle: "solid" | "dashed" | "dotted";
  roughness: number;
  opacity: number;
  groupIds: string[];
  frameId: string | null;
  index: string;
  roundness: { type: 2 | 3 } | null;
  seed: number;
  version: number;
  versionNonce: number;
  isDeleted: false;
  boundElements: ExcalidrawBoundElement[] | null;
  updated: number;
  link: string | null;
  locked: boolean;
  customData?: { lark: LarkCustomData };
}

export interface ExcalidrawShapeElement extends ExcalidrawBaseElement {
  type: "rectangle" | "ellipse" | "diamond";
}

export interface ExcalidrawTextElement extends ExcalidrawBaseElement {
  type: "text";
  text: string;
  originalText: string;
  fontSize: number;
  fontFamily: number;
  textAlign: "left" | "center" | "right";
  verticalAlign: "top" | "middle" | "bottom";
  containerId: string | null;
  autoResize: boolean;
  lineHeight: number;
  baseFontSize?: number;
  labelPosition?: number | null;
}

export interface ExcalidrawArrowElement extends ExcalidrawBaseElement {
  type: "arrow";
  points: Point[];
  lastCommittedPoint: null;
  elbowed: boolean;
  startBinding: ExcalidrawBinding | null;
  endBinding: ExcalidrawBinding | null;
  startArrowhead: ExcalidrawArrowhead;
  endArrowhead: ExcalidrawArrowhead;
}

export interface ExcalidrawLineElement extends ExcalidrawBaseElement {
  type: "line";
  points: Point[];
  lastCommittedPoint: null;
  polygon: boolean;
  startBinding: null;
  endBinding: null;
  startArrowhead: null;
  endArrowhead: null;
}

export interface ExcalidrawFrameElement extends ExcalidrawBaseElement {
  type: "frame";
  name: string;
}

export interface ExcalidrawFreedrawElement extends ExcalidrawBaseElement {
  type: "freedraw";
  points: Point[];
  pressures: number[];
  simulatePressure: boolean;
  lastCommittedPoint: null;
}

export interface ExcalidrawStickyNoteElement extends ExcalidrawBaseElement {
  type: "stickynote";
  baseHeight: number;
}

export interface ExcalidrawImageElement extends ExcalidrawBaseElement {
  type: "image";
  fileId: string;
  scale: Point;
  crop: null;
  status: "saved";
}

/** Union of all Excalidraw v2 elements produced by the reverse converter. */
export type ExcalidrawElement =
  | ExcalidrawShapeElement
  | ExcalidrawTextElement
  | ExcalidrawArrowElement
  | ExcalidrawLineElement
  | ExcalidrawFrameElement
  | ExcalidrawFreedrawElement
  | ExcalidrawStickyNoteElement
  | ExcalidrawImageElement;

/** Embedded binary asset stored under `scene.files`. */
export interface ExcalidrawFile {
  id: string;
  mimeType: string;
  created: number;
  dataURL: string;
}

/** Excalidraw v2 scene document produced from Feishu whiteboard nodes. */
export interface ExcalidrawScene {
  type: "excalidraw";
  version: 2;
  source: string;
  elements: ExcalidrawElement[];
  appState: {
    gridSize: number;
    gridStep: number;
    gridModeEnabled: boolean;
    viewBackgroundColor: string;
    currentItemRoughness: number;
  };
  files: Record<string, ExcalidrawFile>;
}

/** Image bytes and optional HTTP content-type returned by an image loader. */
export type LoadedImage = {
  data: Buffer;
  contentType?: string;
};

/** Callback for downloading Feishu media tokens during online export. */
export type ImageLoader = (
  fileToken: string,
  nodeId: string,
) => Promise<LoadedImage>;

/** Options controlling Feishu-to-Excalidraw conversion. */
export type FromLarkOptions = {
  loadImage?: ImageLoader;
};

/** Check for a non-array JSON object before reading fields. */
export function isRecord(value: unknown): value is InputRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Check an own string key before indexing a lookup table. */
export function hasKey<T extends object>(
  record: T,
  key: unknown,
): key is keyof T {
  return typeof key === "string" && Object.hasOwn(record, key);
}

/** Identify the source element types that become connectors. */
export function isConnector(type: ElementType): type is "arrow" | "line" {
  return type === "arrow" || type === "line";
}

/** Require a finite number for a canvas or style field. */
export function requireNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${field}: expected a finite number`);
  }
  return value;
}

/** Return a finite number or a fallback when null/undefined. */
export function optionalNumber(
  value: unknown,
  field: string,
  fallback: number,
): number {
  if (value === undefined || value === null) return fallback;
  return requireNumber(value, field);
}

/** Return a finite number if valid, otherwise undefined. */
export function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** Write a source value as part of a conversion warning. */
export function describe(value: unknown): string {
  return typeof value === "string"
    ? `'${value}'`
    : value == null
      ? "None"
      : (JSON.stringify(value) ?? String(value));
}

/** Safely parses `element.customData.lark` into a typed `LarkCustomData` object. */
export function readLarkCustomData(
  element: SourceElement,
): LarkCustomData | undefined {
  if (!isRecord(element.customData) || !isRecord(element.customData.lark)) {
    return undefined;
  }
  const raw = element.customData.lark;
  const result: LarkCustomData = {};

  if (
    isRecord(raw.svg) &&
    typeof raw.svg.fileId === "string" &&
    raw.svg.fileId.length > 0
  ) {
    const svgKey =
      typeof raw.svg.key === "string" && raw.svg.key.length > 0
        ? raw.svg.key
        : undefined;
    const svgType =
      typeof raw.svg.type === "number" &&
      Number.isInteger(raw.svg.type) &&
      raw.svg.type > 0
        ? raw.svg.type
        : undefined;
    result.svg = {
      fileId: raw.svg.fileId,
      ...(svgKey !== undefined ? { key: svgKey } : {}),
      ...(svgType !== undefined ? { type: svgType } : {}),
    };
  }

  if (typeof raw.shape === "string" && /^[a-z0-9_]+$/i.test(raw.shape)) {
    result.shape = raw.shape;
  }

  if (
    isRecord(raw.section) &&
    typeof raw.section.groupId === "string" &&
    raw.section.groupId.length > 0
  ) {
    result.section = {
      groupId: raw.section.groupId,
      ...(typeof raw.section.title === "string"
        ? { title: raw.section.title }
        : {}),
    };
  }

  if (raw.sectionBackdrop === true) {
    result.sectionBackdrop = true;
  }

  if (
    typeof raw.sectionTitleFor === "string" &&
    raw.sectionTitleFor.length > 0
  ) {
    result.sectionTitleFor = raw.sectionTitleFor;
  }

  if (typeof raw.svgTextFor === "string" && raw.svgTextFor.length > 0) {
    result.svgTextFor = raw.svgTextFor;
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** Derives a deterministic positive 31-bit integer from a stable key. */
export function deterministicInt(key: string): number {
  const digest = createHash("sha256").update(key, "utf8").digest();
  return digest.readUInt32BE(0) & 0x7fffffff || 1;
}

/** Encodes a non-negative integer order index as a strictly ascending fractional-index key. */
export function fractionalIndex(position: number): string {
  if (!Number.isInteger(position) || position < 0) {
    throw new RangeError(
      `fractionalIndex: expected a non-negative integer, got ${String(position)}`,
    );
  }
  const base = BASE62.length;
  if (position < base) {
    return `a${BASE62[position]}`;
  }
  let remaining = position - base;
  let width = 2;
  let capacity = base * base;
  while (remaining >= capacity) {
    remaining -= capacity;
    width += 1;
    capacity *= base;
  }
  const prefix = String.fromCharCode("a".charCodeAt(0) + width - 1);
  let digits = "";
  for (let index = 0; index < width; index += 1) {
    digits = `${BASE62[remaining % base]}${digits}`;
    remaining = Math.floor(remaining / base);
  }
  return `${prefix}${digits}`;
}

/** Allocates a unique deterministic element ID based on a preferred name. */
export function allocateId(preferred: string, used: Set<string>): string {
  if (!used.has(preferred)) {
    used.add(preferred);
    return preferred;
  }
  let suffix = 1;
  while (used.has(`${preferred}:${suffix}`)) {
    suffix += 1;
  }
  const id = `${preferred}:${suffix}`;
  used.add(id);
  return id;
}

/** Extracts the raw `nodes` array from either a raw payload or a Lark CLI envelope. */
export function extractRawNodes(input: unknown): unknown[] {
  if (!isRecord(input)) {
    throw new Error("expected a Feishu whiteboard nodes JSON object");
  }
  if (Array.isArray(input.nodes)) {
    return input.nodes;
  }
  if (isRecord(input.data) && Array.isArray(input.data.nodes)) {
    return input.data.nodes;
  }
  throw new Error(
    "expected a Feishu whiteboard payload with a nodes array or data.nodes array",
  );
}
