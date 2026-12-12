import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";

import {
  degreesToRadians,
  normalizeDegrees,
  pointAlongPath,
  radiansToDegrees,
  toCanvasTransform,
  toLocalTransform,
} from "./geometry.js";
import {
  EXCALIDRAW_TO_FEISHU_ARROWHEAD,
  FEISHU_TO_EXCALIDRAW_ARROWHEAD,
  strokeStyleToFeishu,
  strokeWidthToFeishu,
} from "./mappings.js";
import { detectImageMime, embeddedImage, ensureSvgXmlns } from "./media.js";
import {
  allocateId,
  extractRawNodes,
  fractionalIndex,
  readLarkCustomData,
} from "./model.js";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==";
const PNG_BYTES = Buffer.from(PNG_BASE64, "base64");
const JPG_BYTES = Buffer.from([
  0xff,
  0xd8,
  0xff,
  0xe0,
  0x00,
  0x10,
]);

describe("shared/geometry", () => {
  it("normalizes negative and tiny negative degrees strictly into [0, 360)", () => {
    expect(normalizeDegrees(0)).toBe(0);
    expect(Object.is(normalizeDegrees(-0), -0)).toBe(false);
    expect(normalizeDegrees(-1e-17)).toBe(0);
    expect(normalizeDegrees(-90)).toBe(270);
    expect(normalizeDegrees(450)).toBe(90);
    expect(radiansToDegrees(-1e-18)).toBe(0);
    expect(degreesToRadians(360)).toBe(0);
  });

  it("toCanvasTransform and toLocalTransform are exact inverses across rotations", () => {
    const parent = { x: 100, y: 200, width: 300, height: 180, angle: 37 };
    const local = { x: 40, y: 25, width: 80, height: 50, angle: 15 };
    const canvas = toCanvasTransform(local, parent);
    const restored = toLocalTransform(canvas, parent);

    expect(restored.x).toBeCloseTo(local.x, 8);
    expect(restored.y).toBeCloseTo(local.y, 8);
    expect(restored.width).toBe(local.width);
    expect(restored.height).toBe(local.height);
    expect(restored.angle).toBeCloseTo(local.angle, 8);
  });

  it("interpolates arc-length positions along polylines", () => {
    const path: [
      number,
      number,
    ][] = [
      [
        0,
        0,
      ],
      [
        100,
        0,
      ],
      [
        100,
        100,
      ],
    ];
    expect(pointAlongPath(path, 0)).toEqual([
      0,
      0,
    ]);
    expect(pointAlongPath(path, 0.5)).toEqual([
      100,
      0,
    ]);
    expect(pointAlongPath(path, 0.75)).toEqual([
      100,
      50,
    ]);
    expect(pointAlongPath(path, 1)).toEqual([
      100,
      100,
    ]);
  });
});

describe("shared/mappings", () => {
  it("round-trips all canonical arrowheads and maps legacy aliases", () => {
    for (const [
      feishuHead,
      excalidrawHead,
    ] of FEISHU_TO_EXCALIDRAW_ARROWHEAD) {
      expect(EXCALIDRAW_TO_FEISHU_ARROWHEAD.get(excalidrawHead)).toBe(
        feishuHead,
      );
    }
    expect(EXCALIDRAW_TO_FEISHU_ARROWHEAD.get("dot")).toBe("circle_arrow");
    expect(EXCALIDRAW_TO_FEISHU_ARROWHEAD.get("crowfoot_one")).toBe(
      "single_arrow",
    );
    expect(strokeWidthToFeishu(1)).toBe("extra_narrow");
    expect(strokeWidthToFeishu(2)).toBe("narrow");
    expect(strokeWidthToFeishu(4)).toBe("medium");
    expect(strokeWidthToFeishu(6)).toBe("bold");
    expect(strokeStyleToFeishu("dashed", false)).toBe("dash");
    expect(strokeStyleToFeishu("dotted", false)).toBe("dot");
    expect(strokeStyleToFeishu("solid", true)).toBe("none");
  });
});

describe("shared/media", () => {
  it("detects PNG, JPEG, GIF, WebP, SVG (including uppercase/prolog/DOCTYPE), and header fallback", () => {
    expect(detectImageMime(PNG_BYTES)).toBe("image/png");
    expect(detectImageMime(JPG_BYTES)).toBe("image/jpeg");
    expect(detectImageMime(Buffer.from("GIF89a1234"))).toBe("image/gif");
    expect(detectImageMime(Buffer.from("RIFF1234WEBP"))).toBe("image/webp");
    expect(detectImageMime(Buffer.from("<SVG viewBox='0 0 1 1'/>"))).toBe(
      "image/svg+xml",
    );
    expect(
      detectImageMime(
        Buffer.from('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"><svg/>'),
      ),
    ).toBe("image/svg+xml");
    expect(
      detectImageMime(Buffer.from("binary-bytes"), "image/avif; charset=utf-8"),
    ).toBe("image/avif");
    expect(
      detectImageMime(Buffer.from("binary-bytes"), "application/octet-stream"),
    ).toBeUndefined();
  });

  it("decodes embedded PNG/JPEG/SVG data URLs with tolerant RFC 2397 headers and validates errors", () => {
    const spacedPng = `${PNG_BASE64.slice(0, 20)}\n${PNG_BASE64.slice(20)}`;
    const parsedPng = embeddedImage(
      {
        files: {
          f1: { dataURL: `DATA:IMAGE/PNG;charset=utf-8;BASE64,${spacedPng}` },
        },
      },
      { id: "img", fileId: "f1" },
    );
    expect(parsedPng).toEqual({
      kind: "raster",
      asset: { suffix: ".png", data: PNG_BYTES },
    });

    const gifBytes = Buffer.from("GIF89a1234");
    const webpBytes = Buffer.from("RIFF1234WEBP");
    expect(
      embeddedImage(
        {
          files: {
            g1: {
              dataURL: `data:image/gif;base64,${gifBytes.toString("base64")}`,
            },
          },
        },
        { id: "img-gif", fileId: "g1" },
      ),
    ).toEqual({ kind: "raster", asset: { suffix: ".gif", data: gifBytes } });
    expect(
      embeddedImage(
        {
          files: {
            w1: {
              dataURL: `data:image/webp;base64,${webpBytes.toString("base64")}`,
            },
          },
        },
        { id: "img-webp", fileId: "w1" },
      ),
    ).toEqual({ kind: "raster", asset: { suffix: ".webp", data: webpBytes } });

    const parsedSvg = embeddedImage(
      {
        files: {
          s1: {
            dataURL: `data:image/svg+xml;utf8,${encodeURIComponent('<svg width="10" height="10"/>')}`,
          },
        },
      },
      {
        id: "svg",
        fileId: "s1",
        scale: [
          -1,
          1,
        ],
      },
    );
    expect(parsedSvg).toEqual({
      kind: "svg",
      svgCode: '<svg width="10" height="10"/>',
      hFlip: true,
      vFlip: false,
    });

    expect(ensureSvgXmlns('<svg width="10"/>')).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10"/>',
    );

    // Error cases
    expect(() =>
      embeddedImage(
        { files: { f1: { dataURL: `data:image/png;base64,${PNG_BASE64}` } } },
        { id: "img", fileId: "f1", crop: { x: 0 } },
      ),
    ).toThrow(/cropped/);

    expect(() =>
      embeddedImage(
        { files: { f1: { dataURL: `data:image/png;base64,${PNG_BASE64}` } } },
        {
          id: "img",
          fileId: "f1",
          scale: [
            -1,
            1,
          ],
        },
      ),
    ).toThrow(/flipped/);

    expect(() =>
      embeddedImage(
        { files: { f1: { dataURL: "data:image/png;base64,not!!base64" } } },
        { id: "img", fileId: "f1" },
      ),
    ).toThrow(/invalid base64/);

    expect(() =>
      embeddedImage(
        {
          files: {
            f1: {
              dataURL: `data:image/png;base64,${JPG_BYTES.toString("base64")}`,
            },
          },
        },
        { id: "img", fileId: "f1" },
      ),
    ).toThrow(/invalid \.png image signature/);

    expect(() =>
      embeddedImage(
        {
          files: { s1: { dataURL: "data:image/svg+xml;utf8,<div>nope</div>" } },
        },
        { id: "svg", fileId: "s1" },
      ),
    ).toThrow(/valid SVG/);
  });
});

describe("shared/model helpers", () => {
  it("generates strictly ascending fractional indices across single and multi-digit ranges", () => {
    const indices = Array.from({ length: 140 }, (_, i) => fractionalIndex(i));
    for (let i = 1; i < indices.length; i += 1) {
      expect(indices[i - 1]! < indices[i]!).toBe(true);
    }
    expect(() => fractionalIndex(-1)).toThrow(RangeError);
    expect(() => fractionalIndex(1.5)).toThrow(RangeError);
  });

  it("allocates unique IDs, validates raw node envelopes, and reads typed LarkCustomData", () => {
    const used = new Set<string>();
    expect(allocateId("a", used)).toBe("a");
    expect(allocateId("a", used)).toBe("a:1");
    expect(allocateId("a", used)).toBe("a:2");

    expect(extractRawNodes({ nodes: [1] })).toEqual([1]);
    expect(extractRawNodes({ ok: true, data: { nodes: [2] } })).toEqual([2]);
    expect(() => extractRawNodes(null)).toThrow(/JSON object/);
    expect(() => extractRawNodes({})).toThrow(/nodes array/);

    expect(
      readLarkCustomData({
        id: "r1",
        customData: {
          lark: {
            shape: "cylinder",
            svgTextFor: "p1:1",
            section: { groupId: "section:t1", title: "S" },
          },
        },
      }),
    ).toEqual({
      shape: "cylinder",
      svgTextFor: "p1:1",
      section: { groupId: "section:t1", title: "S" },
    });
  });
});
