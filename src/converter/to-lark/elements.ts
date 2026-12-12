import { clamp, radiansToDegrees, round } from "../shared/geometry.js";
import {
  DEFAULT_STROKE_COLOR,
  EXCALIDRAW_VERTICAL_ALIGN_TO_FEISHU,
  hexColor,
  strokeStyleToFeishu,
  strokeWidthToFeishu,
} from "../shared/mappings.js";
import { SHAPES, hasKey, isConnector, requireNumber } from "../shared/model.js";
import type {
  BoardText,
  Geometry,
  NodeStyle,
  SectionStyle,
  SourceElement,
  SupportedElement,
} from "../shared/model.js";

/** Read an element bounding box and convert radians to normalized degrees in `[0, 360)`. */
export function geometry(element: SupportedElement): Geometry {
  const { id } = element;
  const x = requireNumber(element.x, `${id}.x`);
  const y = requireNumber(element.y, `${id}.y`);
  const width = requireNumber(element.width, `${id}.width`);
  const height = requireNumber(element.height, `${id}.height`);
  const minimum =
    isConnector(element.type) || element.type === "freedraw" ? 0 : 1;
  if (width < minimum || height < minimum) {
    throw new Error(`${id}: invalid width or height`);
  }
  const radians = requireNumber(
    element.angle === undefined ? 0 : element.angle,
    "angle",
  );
  return { x, y, width, height, angle: radiansToDegrees(radians) };
}

/** Read element opacity clamped to `[0, 100]`. */
export function elementOpacity(element: SourceElement): number {
  return clamp(
    requireNumber(
      element.opacity === undefined ? 100 : element.opacity,
      "opacity",
    ),
    0,
    100,
  );
}

/** Translate stroke and fill properties into native Feishu node styling. */
export function nodeStyle(element: SupportedElement): NodeStyle {
  const opacity = elementOpacity(element);
  const width = requireNumber(
    element.strokeWidth === undefined ? 2 : element.strokeWidth,
    "strokeWidth",
  );
  const stroke = element.strokeColor;
  const transparentStroke = stroke === "transparent";
  const style: NodeStyle = {
    border_color: hexColor(stroke) ?? DEFAULT_STROKE_COLOR,
    border_color_type: 1,
    border_opacity: transparentStroke ? 0 : opacity,
    border_width: strokeWidthToFeishu(width),
    border_style: strokeStyleToFeishu(element.strokeStyle, transparentStroke),
  };
  if (hasKey(SHAPES, element.type)) {
    const fill = hexColor(element.backgroundColor);
    return {
      ...style,
      fill_color: fill ?? "#ffffff",
      fill_color_type: 1,
      fill_opacity: fill ? opacity : 0,
    };
  }
  return style;
}

/**
 * Translate Excalidraw element visuals into a Feishu `section` style.
 * Deliberately omits `border_color` (Feishu POST /nodes error 2890002).
 */
export function sectionStyleFromElement(
  element: SourceElement,
  options: { includeBorder: boolean },
): SectionStyle | undefined {
  const opacity = elementOpacity(element);
  const style: SectionStyle = {};
  if (options.includeBorder) {
    const stroke = element.strokeColor;
    if (stroke === "transparent" || opacity === 0) {
      style.border_style = "none";
    } else {
      const width = requireNumber(
        element.strokeWidth === undefined ? 1 : element.strokeWidth,
        "strokeWidth",
      );
      style.border_opacity = opacity;
      style.border_width = strokeWidthToFeishu(width);
      style.border_style = strokeStyleToFeishu(element.strokeStyle, false);
    }
  }
  const fill = hexColor(element.backgroundColor);
  if (fill) {
    style.fill_color = fill;
    style.fill_color_type = 1;
    style.fill_opacity = opacity;
  }
  return Object.keys(style).length > 0 ? style : undefined;
}

/** Extracts Feishu `BoardText` formatting from an Excalidraw text element. */
export function nodeText(element: SourceElement, bound = false): BoardText {
  const text = element.text === undefined ? element.originalText : element.text;
  if (typeof text !== "string") {
    throw new TypeError(`${element.id}: text must be a string`);
  }
  const align =
    element.textAlign === undefined
      ? bound
        ? "center"
        : "left"
      : element.textAlign;
  const fontSize = element.fontSize === undefined ? 20 : element.fontSize;
  return {
    text,
    font_size: Math.max(1, round(requireNumber(fontSize, "fontSize"))),
    horizontal_align: align === "center" || align === "right" ? align : "left",
    vertical_align: hasKey(
      EXCALIDRAW_VERTICAL_ALIGN_TO_FEISHU,
      element.verticalAlign,
    )
      ? EXCALIDRAW_VERTICAL_ALIGN_TO_FEISHU[element.verticalAlign]
      : bound
        ? "mid"
        : "top",
    text_color: hexColor(element.strokeColor) ?? DEFAULT_STROKE_COLOR,
    text_color_type: 1,
  };
}
