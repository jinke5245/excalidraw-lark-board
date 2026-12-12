import { Buffer } from "node:buffer";
import { hasKey, isRecord } from "./model.js";
import type { InputRecord, SourceElement } from "./model.js";

/** Identifying bytes at the start of a PNG. */
const PNG_SIGNATURE = Buffer.from([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
]);

/** Identifying bytes at the start of a JPEG. */
const JPEG_SIGNATURE = Buffer.from([
  0xff,
  0xd8,
  0xff,
]);

/** Validated raster bytes with the extension used for Feishu media upload. */
export type RasterAsset = {
  suffix: ".png" | ".jpg" | ".gif" | ".webp";
  data: Buffer;
};

const RASTER_SUFFIX_BY_MIME: Record<string, RasterAsset["suffix"]> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
};

/** Validated embedded media extracted from an Excalidraw image element. */
export type EmbeddedImage =
  | { kind: "raster"; asset: RasterAsset }
  | { kind: "svg"; svgCode: string; hFlip: boolean; vFlip: boolean };

/** Ensures inline SVG markup carries the standard XML namespace required by image data URLs. */
export function ensureSvgXmlns(rawSvg: string): string {
  return /<svg\b[^>]*\bxmlns=/i.test(rawSvg)
    ? rawSvg
    : rawSvg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}

/** Returns true when markup contains an `<svg` root tag. */
export function isValidSvgMarkup(markup: string): boolean {
  return /<svg\b/i.test(markup.trim());
}

/** Detects image MIME type from file magic bytes, falling back to an `image/*` header. */
export function detectImageMime(
  data: Buffer,
  contentType?: string,
): string | undefined {
  if (
    data.length >= PNG_SIGNATURE.length &&
    data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    return "image/png";
  }
  if (
    data.length >= JPEG_SIGNATURE.length &&
    data.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE)
  ) {
    return "image/jpeg";
  }
  if (data.length >= 6) {
    const header = data.subarray(0, 6).toString("ascii");
    if (header === "GIF87a" || header === "GIF89a") return "image/gif";
  }
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString("ascii") === "RIFF" &&
    data.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  const textHead = data.subarray(0, 512).toString("utf8").trimStart();
  if (
    /^<svg\b/i.test(textHead) ||
    ((/^<\?xml\b/i.test(textHead) ||
      /^<!doctype\s+svg\b/i.test(textHead) ||
      textHead.startsWith("<!--")) &&
      /<svg\b/i.test(textHead))
  ) {
    return "image/svg+xml";
  }
  if (contentType) {
    const normalized = contentType.split(";", 1)[0]?.trim().toLowerCase();
    if (normalized?.startsWith("image/")) return normalized;
  }
  return undefined;
}

function decodeBase64Strict(encoded: string, label: string): Buffer {
  const compact = encoded.replace(/\s+/g, "");
  if (
    compact.length === 0 ||
    compact.length % 4 === 1 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(compact)
  ) {
    throw new Error(`invalid base64 ${label}`);
  }
  const padded =
    compact.length % 4 === 0
      ? compact
      : compact + "=".repeat(4 - (compact.length % 4));
  const data = Buffer.from(padded, "base64");
  if (data.toString("base64") !== padded) {
    throw new Error(`invalid base64 ${label}`);
  }
  return data;
}

function parseDataUrlHeader(header: string): {
  mimeType: string;
  isBase64: boolean;
} {
  if (!header.toLowerCase().startsWith("data:")) {
    throw new Error("expected an embedded PNG, JPEG, or SVG");
  }
  const tokens = header
    .slice("data:".length)
    .split(";")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const mimeType = tokens[0] ?? "";
  const isBase64 = tokens.slice(1).includes("base64");
  return { mimeType, isBase64 };
}

function decodeSvgPayload(payload: string, isBase64: boolean): string {
  let svgCode: string;
  if (isBase64) {
    svgCode = decodeBase64Strict(payload, "SVG data").toString("utf8");
  } else {
    try {
      svgCode = payload.includes("%") ? decodeURIComponent(payload) : payload;
    } catch {
      svgCode = payload;
    }
  }
  const trimmed = svgCode.trim();
  if (!isValidSvgMarkup(trimmed)) {
    throw new Error("expected valid SVG markup");
  }
  return trimmed;
}

function decodeRasterPayload(
  mimeType: string,
  isBase64: boolean,
  encoded: string,
): RasterAsset {
  const suffix = RASTER_SUFFIX_BY_MIME[mimeType];
  if (!isBase64 || !suffix) {
    throw new Error("expected an embedded PNG, JPEG, GIF, WebP, or SVG");
  }
  const data = decodeBase64Strict(encoded, "image data");
  if (detectImageMime(data) !== mimeType) {
    throw new Error(`invalid ${suffix} image signature`);
  }
  return { suffix, data };
}

function readScale(element: SourceElement): [
  number,
  number,
] {
  const scale =
    element.scale === undefined
      ? [
          1,
          1,
        ]
      : element.scale;
  if (
    !Array.isArray(scale) ||
    scale.length !== 2 ||
    (scale[0] !== 1 && scale[0] !== -1) ||
    (scale[1] !== 1 && scale[1] !== -1)
  ) {
    throw new Error(
      `${element.id}: cropped or scaled images are not supported`,
    );
  }
  return [
    scale[0],
    scale[1],
  ];
}

/** Find and validate the embedded PNG, JPEG, or SVG asset for an Excalidraw image element. */
export function embeddedImage(
  scene: InputRecord,
  element: SourceElement,
): EmbeddedImage {
  if (element.crop) {
    throw new Error(
      `${element.id}: cropped or flipped images are not supported`,
    );
  }
  const [
    sx,
    sy,
  ] = readScale(element);
  const { files } = scene;
  const asset =
    isRecord(files) && hasKey(files, element.fileId)
      ? files[element.fileId]
      : undefined;
  if (!isRecord(asset)) {
    throw new TypeError(`${element.id}: missing embedded image file`);
  }
  const value = asset.dataURL;
  if (typeof value !== "string") {
    throw new TypeError("expected a PNG, JPEG, or SVG data URL");
  }
  const separator = value.indexOf(",");
  if (separator < 0) {
    throw new Error("expected an embedded PNG, JPEG, or SVG");
  }
  const header = value.slice(0, separator);
  const payload = value.slice(separator + 1);
  const { mimeType, isBase64 } = parseDataUrlHeader(header);

  if (mimeType === "image/svg+xml") {
    return {
      kind: "svg",
      svgCode: decodeSvgPayload(payload, isBase64),
      hFlip: sx === -1,
      vFlip: sy === -1,
    };
  }
  // shortcut: preserve original raster pixels, add transforms when flip support is needed.
  if (sx !== 1 || sy !== 1) {
    throw new Error(
      `${element.id}: cropped or flipped images are not supported`,
    );
  }
  return {
    kind: "raster",
    asset: decodeRasterPayload(mimeType, isBase64, payload),
  };
}
