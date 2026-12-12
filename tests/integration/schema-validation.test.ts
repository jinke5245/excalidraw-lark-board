import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ErrorObject, ValidateFunction } from "ajv/dist/2020.js";
import { beforeAll, describe, expect, test } from "vitest";

import { convert, convertFromLark } from "../../src/converter/index.js";
import {
  createSchemaValidator,
  listFiles,
} from "../helpers/schemas/validator.js";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const larkSchemaDir = join(repoRoot, "schemas/lark");
const excalidrawSchemaDir = join(repoRoot, "schemas/excalidraw");
const fixturesDir = join(repoRoot, "tests/fixtures/whiteboard-payload");
const examplesDir = join(repoRoot, "examples");

const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==",
  "base64",
);

function validationErrors(
  validate: ValidateFunction,
  data: unknown,
): ErrorObject[] {
  return validate(data) ? [] : (validate.errors ?? []);
}

function hasErrorAt(
  validate: ValidateFunction,
  data: unknown,
  expectedPath: string,
  expectedKeyword: string,
): { valid: boolean; matched: boolean; errors: ErrorObject[] } {
  const valid = Boolean(validate(data));
  const errors = validate.errors ?? [];
  const matched = errors.some(
    (err) =>
      err.instancePath.startsWith(expectedPath) &&
      err.keyword === expectedKeyword,
  );
  return { valid, matched, errors };
}

describe("JSON Schema validation contracts (strict Draft 2020-12)", () => {
  let validateLark: ValidateFunction;
  let validateExcalidraw: ValidateFunction;
  let larkSchemaCount: number;
  let excalidrawSchemaCount: number;

  beforeAll(async () => {
    const [
      lark,
      excalidraw,
    ] = await Promise.all([
      createSchemaValidator(larkSchemaDir, "whiteboard-nodes.schema.json"),
      createSchemaValidator(excalidrawSchemaDir, "scene.schema.json"),
    ]);
    validateLark = lark.validate;
    validateExcalidraw = excalidraw.validate;
    larkSchemaCount = lark.count;
    excalidrawSchemaCount = excalidraw.count;
  });

  test("compiles all Lark and Excalidraw JSON Schemas with canonical $schema/$id under strict mode", () => {
    expect(larkSchemaCount).toBe(11);
    expect(excalidrawSchemaCount).toBe(15);
  });

  test("validates all repository .nodes.json fixtures and examples against schemas/lark", async () => {
    const files = [
      ...(await listFiles(fixturesDir, ".nodes.json")),
      ...(await listFiles(examplesDir, ".nodes.json")),
    ];
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const data: unknown = JSON.parse(await readFile(file, "utf8"));
      expect(validationErrors(validateLark, data)).toEqual([]);
    }
  });

  test("validates all repository .excalidraw fixtures and examples against schemas/excalidraw", async () => {
    const files = [
      ...(await listFiles(fixturesDir, ".excalidraw")),
      ...(await listFiles(examplesDir, ".excalidraw")),
    ];
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const data: unknown = JSON.parse(await readFile(file, "utf8"));
      expect(validationErrors(validateExcalidraw, data)).toEqual([]);
    }
  });

  test("validates live bidirectional converter outputs across all 9 modeled Lark node types", async () => {
    const sampleBoard = {
      ok: true,
      data: {
        nodes: [
          {
            id: "t1:1",
            type: "section",
            x: 20,
            y: 20,
            width: 300,
            height: 180,
            z_index: 0,
            locked: true,
            section: { title: "" },
            style: {
              border_style: "dash",
              border_width: "extra_narrow",
              border_opacity: 100,
              fill_color: "#fffcf2",
              fill_opacity: 100,
            },
          },
          {
            id: "g1:1",
            type: "group",
            parent_id: "t1:1",
            x: 10,
            y: 10,
            width: 120,
            height: 60,
            z_index: 0,
          },
          {
            id: "o1:1",
            type: "composite_shape",
            parent_id: "g1:1",
            x: 0,
            y: 0,
            width: 100,
            height: 50,
            z_index: 0,
            locked: true,
            composite_shape: { type: "cylinder" },
            style: {
              border_color: "#1e1e1e",
              border_style: "dot",
              border_width: "narrow",
              fill_color: "#f3f5fc",
              fill_opacity: 100,
            },
            text: { text: "存储", font_size: 16 },
          },
          {
            id: "a1:1",
            type: "text_shape",
            parent_id: "t1:1",
            x: 10,
            y: 90,
            width: 120,
            height: 28,
            z_index: 1,
            text: { text: "说明文字", font_size: 14 },
          },
          {
            id: "p1:1",
            type: "svg",
            parent_id: "t1:1",
            x: 150,
            y: 20,
            width: 26,
            height: 26,
            z_index: 2,
            locked: true,
            svg: {
              key: "marker_pirority-o2",
              type: 114,
              svg_code:
                '<svg width="48" height="48" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg"><circle cx="24" cy="24" r="20" fill="#ffc60a"/></svg>',
            },
            text: { text: "1", font_size: 14 },
          },
          {
            id: "i1:1",
            type: "image",
            x: 360,
            y: 20,
            width: 120,
            height: 80,
            z_index: 3,
            image: { token: "tok1" },
          },
          {
            id: "w1:1",
            type: "sticky_note",
            x: 360,
            y: 120,
            width: 160,
            height: 160,
            z_index: 4,
            sticky_note: { show_author_info: false, user_id: "ou_test" },
            style: { fill_color: "#fef1ce", fill_opacity: 100 },
            text: { text: "便签", font_size: 20 },
          },
          {
            id: "y1:1",
            type: "paint",
            x: 20,
            y: 240,
            width: 80,
            height: 30,
            z_index: 5,
            paint: {
              type: "marker",
              width: 4,
              color: "#087f5b",
              lines: [
                { x: 0, y: 0 },
                { x: 80, y: 30 },
              ],
            },
          },
          {
            id: "c1:1",
            type: "connector",
            x: 130,
            y: 55,
            width: 230,
            height: 5,
            z_index: 6,
            connector: {
              shape: "straight",
              start: {
                arrow_style: "none",
                attached_object: {
                  id: "o1:1",
                  snap_to: "right",
                  position: { x: 1, y: 0.5 },
                },
              },
              end: {
                arrow_style: "triangle_arrow",
                attached_object: {
                  id: "i1:1",
                  snap_to: "left",
                  position: { x: 0, y: 0.5 },
                },
              },
            },
          },
        ],
      },
    };

    expect(validationErrors(validateLark, sampleBoard)).toEqual([]);

    const exported = await convertFromLark(sampleBoard, {
      loadImage: async () => ({
        data: PNG_BYTES,
        contentType: "application/octet-stream",
      }),
    });
    expect(exported.warnings).toEqual([
      "o1:1: composite_shape 'cylinder' approximated as rectangle",
    ]);
    expect(validationErrors(validateExcalidraw, exported.scene)).toEqual([]);

    const assets = new Map();
    const roundTripped = await convert(exported.scene, { assets });
    expect(roundTripped.warnings).toEqual([]);
    for (const node of roundTripped.payload.nodes) {
      if (node.type === "image" && node.image && assets.has(node.id)) {
        node.image.token = `uploaded_${node.id}`;
      }
    }
    expect(validationErrors(validateLark, roundTripped.payload)).toEqual([]);
    expect(roundTripped.payload.nodes.length).toBeGreaterThan(0);
  });

  test("rejects malformed Lark nodes including section border_color, flip flags, and empty image token", () => {
    const cases: [
      unknown,
      string,
      string,
    ][] = [
      [
        {
          nodes: [
            {
              id: "o1:bad",
              type: "composite_shape",
              composite_shape: { type: "rect" },
              style: { border_style: "wavy" },
            },
          ],
        },
        "/nodes/0/style/border_style",
        "enum",
      ],
      [
        {
          nodes: [
            {
              id: "o1:bad-shape",
              type: "composite_shape",
              composite_shape: { type: "nonexistent_shape" },
            },
          ],
        },
        "/nodes/0/composite_shape/type",
        "enum",
      ],
      [
        {
          nodes: [
            {
              id: "t1:bad-border",
              type: "section",
              section: { title: "Bad" },
              style: { border_color: "#1e1e1e" },
            },
          ],
        },
        "/nodes/0/style",
        "not",
      ],
      [
        {
          nodes: [
            {
              id: "t1:bad-hflip",
              type: "section",
              section: { title: "Bad" },
              style: { h_flip: true },
            },
          ],
        },
        "/nodes/0/style",
        "not",
      ],
      [
        {
          nodes: [
            {
              id: "t1:bad-vflip",
              type: "section",
              section: { title: "Bad" },
              style: { v_flip: false },
            },
          ],
        },
        "/nodes/0/style",
        "not",
      ],
      [
        {
          nodes: [
            {
              id: "i1:no-token",
              type: "image",
              image: {},
            },
          ],
        },
        "/nodes/0/image",
        "required",
      ],
      [
        {
          nodes: [
            {
              id: "i1:empty-token",
              type: "image",
              image: { token: "" },
            },
          ],
        },
        "/nodes/0/image/token",
        "minLength",
      ],
    ];

    for (const [
      payload,
      expectedPath,
      expectedKeyword,
    ] of cases) {
      const result = hasErrorAt(
        validateLark,
        payload,
        expectedPath,
        expectedKeyword,
      );
      expect(result).toMatchObject({ valid: false, matched: true });
    }
  });

  test("rejects invalid Excalidraw customData.lark keys, incomplete crop, invalid fontFamily, and freedraw options", () => {
    const cases: [
      unknown,
      string,
      string,
    ][] = [
      [
        {
          type: "excalidraw",
          version: 2,
          elements: [
            {
              id: "r1",
              type: "rectangle",
              x: 0,
              y: 0,
              width: 100,
              height: 50,
              customData: { lark: { unknownKey: true } },
            },
          ],
        },
        "/elements/0/customData/lark",
        "additionalProperties",
      ],
      [
        {
          type: "excalidraw",
          version: 2,
          elements: [
            {
              id: "img-svg",
              type: "image",
              x: 0,
              y: 0,
              width: 48,
              height: 48,
              fileId: "f1",
              customData: { lark: { svg: { fileId: "f1", unknown: true } } },
            },
          ],
        },
        "/elements/0/customData/lark/svg",
        "additionalProperties",
      ],
      [
        {
          type: "excalidraw",
          version: 2,
          elements: [
            {
              id: "card-1",
              type: "rectangle",
              x: 0,
              y: 0,
              width: 200,
              height: 120,
              customData: {
                lark: { section: { groupId: "g1", extra: "nope" } },
              },
            },
          ],
        },
        "/elements/0/customData/lark/section",
        "additionalProperties",
      ],
      [
        {
          type: "excalidraw",
          version: 2,
          elements: [
            {
              id: "img1",
              type: "image",
              x: 0,
              y: 0,
              width: 100,
              height: 50,
              fileId: "f1",
              crop: { x: 0, y: 0, width: 50, height: 25 },
            },
          ],
        },
        "/elements/0/crop",
        "required",
      ],
      [
        {
          type: "excalidraw",
          version: 2,
          elements: [
            {
              id: "img2",
              type: "image",
              x: 0,
              y: 0,
              width: 100,
              height: 50,
              fileId: "f1",
              crop: {
                x: 0,
                y: 0,
                width: -1,
                height: 25,
                naturalWidth: 100,
                naturalHeight: 50,
              },
            },
          ],
        },
        "/elements/0/crop/width",
        "minimum",
      ],
      [
        {
          type: "excalidraw",
          version: 2,
          elements: [
            {
              id: "t1",
              type: "text",
              x: 0,
              y: 0,
              width: 80,
              height: 24,
              text: "Hello",
              fontFamily: "Roboto",
            },
          ],
        },
        "/elements/0/fontFamily",
        "pattern",
      ],
      [
        {
          type: "excalidraw",
          version: 2,
          elements: [
            {
              id: "fd1",
              type: "freedraw",
              x: 0,
              y: 0,
              width: 50,
              height: 20,
              points: [
                [
                  0,
                  0,
                ],
              ],
              strokeOptions: { variability: "wobbly", streamline: 0.5 },
            },
          ],
        },
        "/elements/0/strokeOptions/variability",
        "enum",
      ],
    ];

    for (const [
      scene,
      expectedPath,
      expectedKeyword,
    ] of cases) {
      const result = hasErrorAt(
        validateExcalidraw,
        scene,
        expectedPath,
        expectedKeyword,
      );
      expect(result).toMatchObject({ valid: false, matched: true });
    }
  });

  test("accepts valid modern Excalidraw v2 features (ellipse.arc, cardinality arrowheads, binding.mode, custom fontFamily, elbow arrow)", () => {
    const errors = validationErrors(validateExcalidraw, {
      type: "excalidraw",
      version: 2,
      elements: [
        {
          id: "e1",
          type: "ellipse",
          x: 0,
          y: 0,
          width: 80,
          height: 80,
          created: null,
          arc: { start: 0, sweep: Math.PI },
        },
        {
          id: "t1",
          type: "text",
          x: 10,
          y: 10,
          width: 60,
          height: 24,
          text: "Hello",
          fontFamily: "google:Roboto",
        },
        {
          id: "a1",
          type: "arrow",
          x: 80,
          y: 40,
          width: 100,
          height: 0,
          points: [
            [
              0,
              0,
            ],
            [
              100,
              0,
            ],
          ],
          startArrowhead: "cardinality_one",
          endArrowhead: "cardinality_zero_or_many",
          startBinding: {
            elementId: "e1",
            fixedPoint: [
              1,
              0.5,
            ],
            mode: "skip",
          },
          elbowed: true,
          fixedSegments: [
            {
              start: [
                0,
                0,
              ],
              end: [
                100,
                0,
              ],
              index: 0,
            },
          ],
          startIsSpecial: false,
          endIsSpecial: null,
        },
      ],
    });
    expect(errors).toEqual([]);
  });
});
