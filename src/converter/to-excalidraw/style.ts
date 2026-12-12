import { clamp } from "../shared/geometry.js";
import {
  DEFAULT_STROKE_COLOR,
  FEISHU_BORDER_WIDTH_TO_PX,
  FEISHU_TO_EXCALIDRAW_ARROWHEAD,
  SECTION_DEFAULT_BORDER,
  feishuBorderStyleToExcalidraw,
  feishuVerticalAlignToExcalidraw,
  hexColor,
} from "../shared/mappings.js";
import { describe, finiteNumber, hasKey, isRecord } from "../shared/model.js";
import type { ExcalidrawArrowhead, InputRecord } from "../shared/model.js";

const THEME_FILL_COLORS: Record<number, string> = {
  0: "#fef1ce",
  1: "#ffffff",
  2: "#f5f6f7",
  3: "#d0ebff",
  4: "#f3f5fc",
  5: "#d3f9d8",
  6: "#fffcf2",
  7: "#ffd8a8",
  8: "#fff3f0",
  9: "#e5dbff",
};

const THEME_BORDER_COLORS: Record<number, string> = {
  0: "#1e1e1e",
  1: "#8f959e",
  2: "#3370ff",
  3: "#34c724",
  4: "#ff8800",
  5: "#f54a45",
  6: "#7f3bf5",
};

/** Resolved stroke, fill, and opacity fields for an Excalidraw element. */
export type ResolvedStyle = {
  strokeColor: string;
  backgroundColor: string;
  strokeWidth: number;
  strokeStyle: "solid" | "dashed" | "dotted";
  opacity: number;
};

/** Resolved text content, alignment, formatting, and optional single hyperlink. */
export type ResolvedText = {
  text: string;
  fontSize: number;
  textAlign: "left" | "center" | "right";
  verticalAlign: "top" | "middle" | "bottom";
  textColor: string;
  link: string | null;
};

/** Visual classification of a Feishu `section` node as Excalidraw `frame` vs styled `card`. */
export type SectionVisual = {
  kind: "frame" | "card";
  title: string;
  style: ResolvedStyle;
  hasFill: boolean;
  rounded: boolean;
};

function resolveColor(
  explicit: unknown,
  themeCode: unknown,
  palette: Record<number, string>,
): string | undefined {
  const hex = hexColor(explicit);
  if (hex) return hex;
  const code = finiteNumber(themeCode);
  if (code !== undefined && Object.hasOwn(palette, code)) {
    return palette[code];
  }
  return undefined;
}

/** Returns true when a Feishu `border_radius` object specifies any positive corner radius. */
export function hasRoundedCorners(style: unknown): boolean {
  if (!isRecord(style) || !isRecord(style.border_radius)) return false;
  return [
    style.border_radius.top_left,
    style.border_radius.top_right,
    style.border_radius.bottom_left,
    style.border_radius.bottom_right,
  ].some(
    (value) => typeof value === "number" && Number.isFinite(value) && value > 0,
  );
}

/** Converts Feishu `style` properties into Excalidraw stroke/fill/opacity fields. */
export function resolveNodeStyle(
  style: unknown,
  options: {
    defaultStroke?: string;
    defaultFill?: string;
    allowFill?: boolean;
  } = {},
): ResolvedStyle {
  const {
    defaultStroke = DEFAULT_STROKE_COLOR,
    defaultFill = "transparent",
    allowFill = true,
  } = options;
  if (!isRecord(style)) {
    return {
      strokeColor: defaultStroke,
      backgroundColor: allowFill ? defaultFill : "transparent",
      strokeWidth: 2,
      strokeStyle: "solid",
      opacity: 100,
    };
  }

  const borderOpacity = finiteNumber(style.border_opacity);
  const fillOpacity = finiteNumber(style.fill_opacity);
  const borderStyleRaw = style.border_style;
  const noBorder = borderStyleRaw === "none" || borderOpacity === 0;
  const strokeColor = noBorder
    ? "transparent"
    : (resolveColor(
        style.border_color,
        style.theme_border_color_code,
        THEME_BORDER_COLORS,
      ) ?? defaultStroke);

  let backgroundColor = "transparent";
  if (allowFill && fillOpacity !== 0) {
    backgroundColor =
      resolveColor(
        style.fill_color,
        style.theme_fill_color_code,
        THEME_FILL_COLORS,
      ) ?? defaultFill;
  }

  const strokeWidth = hasKey(FEISHU_BORDER_WIDTH_TO_PX, style.border_width)
    ? FEISHU_BORDER_WIDTH_TO_PX[style.border_width]
    : 2;
  const strokeStyle = feishuBorderStyleToExcalidraw(borderStyleRaw);

  const activeOpacities = [
    ...(noBorder || borderOpacity === undefined ? [] : [borderOpacity]),
    ...(allowFill &&
    backgroundColor !== "transparent" &&
    fillOpacity !== undefined
      ? [fillOpacity]
      : []),
  ];
  const opacity =
    activeOpacities.length > 0
      ? clamp(Math.round(Math.max(...activeOpacities)), 0, 100)
      : 100;

  return {
    strokeColor,
    backgroundColor,
    strokeWidth,
    strokeStyle,
    opacity,
  };
}

/** Classifies a Feishu `section` into a native Excalidraw `frame` or a styled `card` rectangle. */
export function classifySection(node: InputRecord): SectionVisual {
  const title =
    isRecord(node.section) && typeof node.section.title === "string"
      ? node.section.title
      : "";
  const rawStyle = isRecord(node.style) ? node.style : undefined;
  const style = resolveNodeStyle(rawStyle, {
    defaultStroke: SECTION_DEFAULT_BORDER,
    defaultFill: "transparent",
  });
  const hasFill = style.backgroundColor !== "transparent";
  const borderStyleRaw = rawStyle?.border_style;
  const hasExplicitBorderColor =
    rawStyle?.border_color !== undefined ||
    (finiteNumber(rawStyle?.theme_border_color_code) !== undefined &&
      Object.hasOwn(
        THEME_BORDER_COLORS,
        finiteNumber(rawStyle?.theme_border_color_code)!,
      ));
  const hasCustomBorder =
    borderStyleRaw === "none" ||
    borderStyleRaw === "dash" ||
    borderStyleRaw === "dashed" ||
    borderStyleRaw === "dot" ||
    borderStyleRaw === "dotted" ||
    style.strokeColor === "transparent" ||
    (hasExplicitBorderColor &&
      style.strokeColor.toLowerCase() !== SECTION_DEFAULT_BORDER);
  const rounded = hasRoundedCorners(rawStyle);
  const kind: "frame" | "card" =
    hasCustomBorder || (title === "" && hasFill) ? "card" : "frame";
  return { kind, title, style, hasFill, rounded };
}

/** Maps a Feishu `arrow_style` string to an Excalidraw arrowhead. */
export function mapArrowhead(
  value: unknown,
  nodeId: string,
  warnings: string[],
): ExcalidrawArrowhead {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string") {
    const mapped = FEISHU_TO_EXCALIDRAW_ARROWHEAD.get(value);
    if (mapped !== undefined) return mapped;
  }
  warnings.push(
    `${nodeId}: ${describe(value)} arrowhead approximated as arrow`,
  );
  return "arrow";
}

/** Extracts plain text and an optional single hyperlink from a Feishu `rich_text` block. */
export function extractRichText(richText: unknown): {
  text: string;
  link: string | null;
} {
  if (!isRecord(richText) || !Array.isArray(richText.paragraphs)) {
    return { text: "", link: null };
  }
  const lines: string[] = [];
  const links = new Set<string>();
  for (const paragraph of richText.paragraphs as unknown[]) {
    if (!isRecord(paragraph) || !Array.isArray(paragraph.elements)) continue;
    let line = "";
    for (const part of paragraph.elements as unknown[]) {
      if (!isRecord(part)) continue;
      if (
        isRecord(part.text_element) &&
        typeof part.text_element.text === "string"
      ) {
        line += part.text_element.text;
      } else if (isRecord(part.link_element)) {
        const href =
          typeof part.link_element.herf === "string"
            ? part.link_element.herf
            : typeof part.link_element.href === "string"
              ? part.link_element.href
              : undefined;
        if (
          typeof part.link_element.text === "string" &&
          part.link_element.text.length > 0
        ) {
          line += part.link_element.text;
        } else if (href) {
          line += href;
        }
        if (href) links.add(href);
      } else if (isRecord(part.mention_user_element)) {
        if (typeof part.mention_user_element.text === "string") {
          line += part.mention_user_element.text;
        } else if (
          typeof part.mention_user_element.user_id === "string" &&
          part.mention_user_element.user_id.length > 0
        ) {
          line += `@${part.mention_user_element.user_id}`;
        }
      } else if (
        isRecord(part.mention_doc_element) &&
        typeof part.mention_doc_element.doc_url === "string" &&
        part.mention_doc_element.doc_url.length > 0
      ) {
        line += part.mention_doc_element.doc_url;
        links.add(part.mention_doc_element.doc_url);
      }
    }
    lines.push(line);
  }
  const joined = lines.every((line) => line.length === 0)
    ? ""
    : lines.join("\n");
  const singleLink = links.size === 1 ? ([...links][0] ?? null) : null;
  return { text: joined, link: singleLink };
}

/** Extracts normalized text content, formatting, and single hyperlink from a Feishu text block. */
export function resolveText(
  value: unknown,
  bound = false,
): ResolvedText | undefined {
  if (!isRecord(value)) return undefined;
  const rich = extractRichText(value.rich_text);
  const rawText =
    typeof value.text === "string" && value.text.length > 0
      ? value.text
      : rich.text;
  const rawFontSize = finiteNumber(value.font_size);
  const fontSize =
    rawFontSize !== undefined && rawFontSize > 0
      ? Math.max(1, rawFontSize)
      : bound
        ? 16
        : 20;
  const align = value.horizontal_align;
  const textAlign: "left" | "center" | "right" =
    align === "center" || align === "right"
      ? align
      : align === "left"
        ? "left"
        : bound
          ? "center"
          : "left";
  const verticalAlign = feishuVerticalAlignToExcalidraw(
    value.vertical_align,
    bound,
  );
  const textColor =
    resolveColor(
      value.text_color,
      value.theme_text_color_code,
      THEME_BORDER_COLORS,
    ) ?? DEFAULT_STROKE_COLOR;
  return {
    text: rawText,
    fontSize,
    textAlign,
    verticalAlign,
    textColor,
    link: rich.link,
  };
}

function charWidthFactor(codePoint: number): number {
  if (codePoint === 0x20 || codePoint === 0x09) return 0.35;
  if (codePoint >= 0x2e80) return 1;
  return 0.6;
}

/** Estimates text box dimensions without a browser using character-width heuristics. */
export function estimateTextBox(
  text: string,
  fontSize: number,
  maxWidth?: number,
): { width: number; height: number } {
  const lineHeight = fontSize * 1.25;
  const rawLines = text.split("\n");
  let widest = 0;
  let totalLines = 0;
  for (const line of rawLines) {
    let lineWidth = 0;
    for (const character of line) {
      const codePoint = character.codePointAt(0) ?? 0x20;
      lineWidth += fontSize * charWidthFactor(codePoint);
    }
    if (maxWidth !== undefined && maxWidth > fontSize && lineWidth > maxWidth) {
      const wrapped = Math.ceil(lineWidth / maxWidth);
      totalLines += wrapped;
      widest = Math.max(widest, maxWidth);
    } else {
      totalLines += 1;
      widest = Math.max(widest, lineWidth);
    }
  }
  const width = Math.max(fontSize, Math.round(widest * 2) / 2);
  const height = Math.max(
    lineHeight,
    Math.round(totalLines * lineHeight * 2) / 2,
  );
  return { width, height };
}
