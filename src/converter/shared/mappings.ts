import { hasKey } from "./model.js";
import type {
  ExcalidrawArrowhead,
  FeishuBorderStyle,
  FeishuBorderWidth,
  Point,
} from "./model.js";

/** Default foreground stroke and text color shared across both conversion directions. */
export const DEFAULT_STROKE_COLOR = "#1e1e1e";
/** Default sticky-note background fill color. */
export const DEFAULT_STICKY_FILL = "#fef1ce";
/** Default Feishu section border color. */
export const SECTION_DEFAULT_BORDER = "#bbbfc4";
/** Default section card header label text color. */
export const SECTION_TITLE_COLOR = "#1f2329";

/** Accept a six-digit hex color string, returning undefined for other formats. */
export function hexColor(value: unknown): string | undefined {
  return typeof value === "string" &&
    value.length === 7 &&
    /^#[a-f0-9]{6}$/i.test(value)
    ? value
    : undefined;
}

/**
 * Canonical 1:1 bidirectional arrowhead pairs between Excalidraw and Feishu.
 * Legacy/alias arrowheads (`dot`, `crowfoot_*`) map onto these canonical entries.
 */
const CANONICAL_ARROWHEAD_PAIRS: readonly (readonly [
  ExcalidrawArrowhead,
  string,
])[] = [
  [
    null,
    "none",
  ],
  [
    "arrow",
    "line_arrow",
  ],
  [
    "triangle",
    "triangle_arrow",
  ],
  [
    "triangle_outline",
    "empty_triangle_arrow",
  ],
  [
    "circle",
    "circle_arrow",
  ],
  [
    "circle_outline",
    "empty_circle_arrow",
  ],
  [
    "diamond",
    "diamond_arrow",
  ],
  [
    "diamond_outline",
    "empty_diamond_arrow",
  ],
  [
    "cardinality_one",
    "single_arrow",
  ],
  [
    "cardinality_many",
    "multi_arrow",
  ],
  [
    "cardinality_exactly_one",
    "exact_single_arrow",
  ],
  [
    "cardinality_zero_or_many",
    "zero_or_multi_arrow",
  ],
  [
    "cardinality_zero_or_one",
    "zero_or_single_arrow",
  ],
  [
    "cardinality_one_or_many",
    "single_or_multi_arrow",
  ],
];

/** Excalidraw arrowhead (including legacy aliases) -> Feishu `arrow_style`. */
export const EXCALIDRAW_TO_FEISHU_ARROWHEAD = new Map<unknown, string>([
  ...CANONICAL_ARROWHEAD_PAIRS,
  [
    "dot",
    "circle_arrow",
  ],
  [
    "crowfoot_one",
    "single_arrow",
  ],
  [
    "crowfoot_many",
    "multi_arrow",
  ],
  [
    "crowfoot_one_or_many",
    "single_or_multi_arrow",
  ],
]);

/** Feishu `arrow_style` -> Excalidraw arrowhead. */
export const FEISHU_TO_EXCALIDRAW_ARROWHEAD = new Map<
  string,
  ExcalidrawArrowhead
>(
  CANONICAL_ARROWHEAD_PAIRS.map(
    ([
      excalidrawHead,
      feishuHead,
    ]) => [
      feishuHead,
      excalidrawHead,
    ],
  ),
);

/** Feishu `border_width` -> Excalidraw numeric `strokeWidth`. */
export const FEISHU_BORDER_WIDTH_TO_PX: Record<FeishuBorderWidth, number> = {
  extra_narrow: 1,
  narrow: 2,
  medium: 4,
  bold: 6,
};

/** Maps Excalidraw numeric `strokeWidth` to Feishu's discrete `border_width` tier. */
export function strokeWidthToFeishu(width: number): FeishuBorderWidth {
  if (width <= 1) return "extra_narrow";
  if (width <= 2) return "narrow";
  if (width <= 4) return "medium";
  return "bold";
}

/** Maps Excalidraw `strokeStyle` (+ optional transparent stroke) to Feishu `border_style`. */
export function strokeStyleToFeishu(
  strokeStyle: unknown,
  transparent = false,
): FeishuBorderStyle {
  if (transparent) return "none";
  if (strokeStyle === "dashed") return "dash";
  if (strokeStyle === "dotted") return "dot";
  return "solid";
}

const FEISHU_BORDER_STYLE_TO_EXCALIDRAW = {
  solid: "solid",
  dash: "dashed",
  dashed: "dashed",
  dot: "dotted",
  dotted: "dotted",
} as const;

/** Maps Feishu `border_style` to Excalidraw `strokeStyle`. */
export function feishuBorderStyleToExcalidraw(
  value: unknown,
): "solid" | "dashed" | "dotted" {
  return hasKey(FEISHU_BORDER_STYLE_TO_EXCALIDRAW, value)
    ? FEISHU_BORDER_STYLE_TO_EXCALIDRAW[value]
    : "solid";
}

/** Excalidraw `verticalAlign` -> Feishu `vertical_align`. */
export const EXCALIDRAW_VERTICAL_ALIGN_TO_FEISHU = {
  top: "top",
  middle: "mid",
  bottom: "bottom",
} as const;

/** Feishu `vertical_align` -> Excalidraw `verticalAlign`. */
export function feishuVerticalAlignToExcalidraw(
  value: unknown,
  bound: boolean,
): "top" | "middle" | "bottom" {
  if (value === "top") return "top";
  if (value === "bottom") return "bottom";
  if (value === "mid" || value === "middle") return "middle";
  return bound ? "middle" : "top";
}

/** Feishu composite_shape names approximated as rounded rectangles in Excalidraw. */
export const ROUND_RECT_SHAPES = new Set([
  "round_rect",
  "round_rect2",
  "flow_chart_round_rect",
  "flow_chart_round_rect2",
]);

/** Feishu composite_shape names approximated as diamonds in Excalidraw. */
export const DIAMOND_SHAPES = new Set([
  "diamond",
  "flow_chart_diamond",
]);

/** Default normalized snap anchor per Feishu `snap_to` side. */
export const SNAP_POINTS: Record<string, Point> = {
  left: [
    0,
    0.5,
  ],
  right: [
    1,
    0.5,
  ],
  top: [
    0.5,
    0,
  ],
  bottom: [
    0.5,
    1,
  ],
};
