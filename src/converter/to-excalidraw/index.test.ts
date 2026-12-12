import { Buffer } from "node:buffer";
import { assert, expect, test } from "vitest";
import { convert, convertFromLark } from "../index.js";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==";
const PNG_BYTES = Buffer.from(PNG_BASE64, "base64");

function board(...nodes: Record<string, unknown>[]) {
  return { nodes };
}

test("accepts raw payload and Lark CLI envelopes and handles empty whiteboards", async () => {
  for (const input of [
    { nodes: [] },
    { data: { nodes: [] } },
    { ok: true, data: { nodes: [] } },
  ]) {
    const { scene, warnings } = await convertFromLark(input);
    expect(warnings).toEqual([]);
    expect(scene).toMatchObject({
      type: "excalidraw",
      version: 2,
      elements: [],
      files: {},
    });
  }
});

test("converts composite_shape subtypes, styles, bound text, and degrades unknown shapes", async () => {
  const { scene, warnings } = await convertFromLark(
    board(
      {
        id: "o1:1",
        type: "composite_shape",
        x: 10,
        y: 20,
        width: 160,
        height: 80,
        angle: 90,
        z_index: 1,
        composite_shape: { type: "round_rect" },
        style: {
          border_color: "#1e1e1e",
          border_opacity: 100,
          border_style: "dash",
          border_width: "medium",
          fill_color: "#d0ebff",
          fill_opacity: 80,
        },
        text: {
          text: "开始",
          font_size: 24,
          horizontal_align: "center",
          vertical_align: "mid",
          text_color: "#1e1e1e",
        },
      },
      {
        id: "o1:2",
        type: "composite_shape",
        x: 200,
        y: 20,
        width: 80,
        height: 60,
        angle: 0,
        z_index: 2,
        composite_shape: { type: "ellipse" },
        text: { text: "" },
      },
      {
        id: "o1:3",
        type: "composite_shape",
        x: 320,
        y: 20,
        width: 90,
        height: 90,
        angle: 0,
        z_index: 3,
        composite_shape: { type: "flow_chart_diamond" },
      },
      {
        id: "o1:4",
        type: "composite_shape",
        x: 440,
        y: 20,
        width: 100,
        height: 60,
        angle: 0,
        z_index: 4,
        composite_shape: { type: "cylinder" },
        text: { text: "DB" },
      },
    ),
  );

  expect(warnings).toEqual([
    "o1:4: composite_shape 'cylinder' approximated as rectangle",
  ]);
  expect(scene.elements).toMatchObject([
    {
      id: "o1:1",
      type: "rectangle",
      x: 10,
      y: 20,
      width: 160,
      height: 80,
      angle: Math.PI / 2,
      roundness: { type: 3 },
      strokeColor: "#1e1e1e",
      backgroundColor: "#d0ebff",
      strokeWidth: 4,
      strokeStyle: "dashed",
      opacity: 100,
      boundElements: [{ id: "o1:1:text", type: "text" }],
    },
    {
      id: "o1:1:text",
      type: "text",
      text: "开始",
      originalText: "开始",
      fontSize: 24,
      textAlign: "center",
      verticalAlign: "middle",
      containerId: "o1:1",
      angle: Math.PI / 2,
    },
    {
      id: "o1:2",
      type: "ellipse",
      boundElements: null,
    },
    {
      id: "o1:3",
      type: "diamond",
      boundElements: null,
    },
    {
      id: "o1:4",
      type: "rectangle",
      roundness: null,
      boundElements: [{ id: "o1:4:text", type: "text" }],
    },
    {
      id: "o1:4:text",
      type: "text",
      text: "DB",
      containerId: "o1:4",
    },
  ]);
});

test("converts text_shape including rich_text links and fallback content", async () => {
  const { scene, warnings } = await convertFromLark(
    board({
      id: "a1:1",
      type: "text_shape",
      x: 40,
      y: 50,
      width: 240,
      height: 28,
      angle: 0,
      z_index: 1,
      text: {
        font_size: 18,
        horizontal_align: "left",
        vertical_align: "mid",
        text: "打开原网页 ↗",
        text_color: "#1f2329",
        rich_text: {
          paragraphs: [
            {
              elements: [
                {
                  element_type: 1,
                  link_element: {
                    herf: "https://example.com/demo",
                    text: "打开原网页 ↗",
                  },
                },
              ],
            },
          ],
        },
      },
    }),
  );

  expect(warnings).toEqual([]);
  expect(scene.elements).toMatchObject([
    {
      id: "a1:1",
      type: "text",
      x: 40,
      y: 50,
      width: 240,
      height: 28,
      text: "打开原网页 ↗",
      originalText: "打开原网页 ↗",
      fontSize: 18,
      textAlign: "left",
      verticalAlign: "middle",
      containerId: null,
      link: "https://example.com/demo",
    },
  ]);
});

test("expands section and nested group coordinates, frameId, groupIds, and cross-section connectors", async () => {
  const { scene, warnings } = await convertFromLark(
    board(
      {
        id: "c1:1",
        type: "connector",
        x: 248,
        y: 120,
        width: 152,
        height: 0,
        angle: 0,
        z_index: 10,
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
            arrow_style: "line_arrow",
            attached_object: {
              id: "o1:3",
              snap_to: "left",
              position: { x: 0, y: 0.5 },
            },
          },
          captions: {
            data: [{ text: "下一步", font_size: 14 }],
          },
          caption_position: 0.5,
        },
        style: {
          border_color: "#1e1e1e",
          border_width: "narrow",
          border_style: "solid",
          border_opacity: 100,
        },
      },
      {
        id: "t1:1",
        type: "section",
        x: 56,
        y: 56,
        width: 224,
        height: 230,
        z_index: 0,
        section: { title: "处理分区" },
      },
      {
        id: "g1:outer",
        type: "group",
        parent_id: "t1:1",
        x: 10,
        y: 10,
        width: 180,
        height: 100,
        z_index: 0,
      },
      {
        id: "g1:inner",
        type: "group",
        parent_id: "g1:outer",
        x: 14,
        y: 14,
        width: 168,
        height: 80,
        z_index: 0,
      },
      {
        id: "o1:1",
        type: "composite_shape",
        parent_id: "g1:inner",
        x: 0,
        y: 0,
        width: 168,
        height: 80,
        z_index: 0,
        composite_shape: { type: "round_rect" },
        text: { text: "开始" },
      },
      {
        id: "o1:3",
        type: "composite_shape",
        x: 400,
        y: 80,
        width: 168,
        height: 80,
        z_index: 1,
        composite_shape: { type: "rect" },
      },
    ),
  );

  expect(warnings).toEqual([]);
  const byId = new Map(
    scene.elements.map((item) => [
      item.id,
      item,
    ]),
  );
  expect(byId.get("t1:1")).toMatchObject({
    type: "frame",
    name: "处理分区",
    x: 56,
    y: 56,
    frameId: null,
  });
  expect(byId.get("o1:1")).toMatchObject({
    type: "rectangle",
    x: 80,
    y: 80,
    frameId: "t1:1",
    groupIds: [
      "group:g1:inner",
      "group:g1:outer",
    ],
    boundElements: [
      { id: "o1:1:text", type: "text" },
      { id: "c1:1", type: "arrow" },
    ],
  });
  expect(byId.get("o1:3")).toMatchObject({
    boundElements: [{ id: "c1:1", type: "arrow" }],
  });
  expect(byId.get("c1:1")).toMatchObject({
    type: "arrow",
    x: 248,
    y: 120,
    width: 152,
    height: 0,
    points: [
      [
        0,
        0,
      ],
      [
        152,
        0,
      ],
    ],
    startArrowhead: null,
    endArrowhead: "arrow",
    startBinding: {
      elementId: "o1:1",
      fixedPoint: [
        1,
        0.5,
      ],
    },
    endBinding: {
      elementId: "o1:3",
      fixedPoint: [
        0,
        0.5,
      ],
    },
    boundElements: [{ id: "c1:1:text", type: "text" }],
  });
  expect(byId.get("c1:1:text")).toMatchObject({
    type: "text",
    text: "下一步",
    containerId: "c1:1",
  });
});

test("preserves section fill colors, border styles (none/solid/dash/dot), and roughness 0", async () => {
  const { scene, warnings } = await convertFromLark(
    board(
      {
        id: "t1:dash",
        type: "section",
        x: 100,
        y: 100,
        width: 160,
        height: 80,
        z_index: 0,
        section: { title: "" },
        style: {
          border_color_type: 0,
          border_opacity: 100,
          border_radius: {
            top_left: 4,
            top_right: 4,
            bottom_left: 4,
            bottom_right: 4,
          },
          border_style: "dash",
          border_width: "extra_narrow",
          fill_color: "#fffcf2",
          fill_opacity: 100,
          theme_border_color_code: -1,
          theme_fill_color_code: 6,
        },
      },
      {
        id: "a1:child",
        type: "text_shape",
        parent_id: "t1:dash",
        x: 20,
        y: 15,
        width: 60,
        height: 20,
        z_index: 0,
        text: { text: "数字资产", font_size: 14 },
      },
      {
        id: "t1:none",
        type: "section",
        x: 100,
        y: 20,
        width: 300,
        height: 40,
        z_index: 1,
        section: { title: "" },
        style: {
          border_style: "none",
          fill_color: "#f5f6f7",
          fill_opacity: 100,
        },
      },
      {
        id: "t1:dot",
        type: "section",
        x: 300,
        y: 100,
        width: 160,
        height: 80,
        z_index: 2,
        section: { title: "点状分区" },
        style: {
          border_color: "#3370ff",
          border_opacity: 100,
          border_style: "dot",
          border_width: "narrow",
          fill_color: "#f3f5fc",
          fill_opacity: 100,
        },
      },
      {
        id: "t1:solid",
        type: "section",
        x: 500,
        y: 100,
        width: 160,
        height: 80,
        z_index: 3,
        section: { title: "" },
        style: {
          border_style: "solid",
          border_width: "extra_narrow",
          fill_color: "#fff3f0",
          fill_opacity: 100,
        },
      },
      {
        id: "t1:titled-bg",
        type: "section",
        x: 700,
        y: 100,
        width: 200,
        height: 120,
        z_index: 4,
        section: { title: "带底色分区" },
        style: {
          border_style: "solid",
          border_width: "extra_narrow",
          fill_color: "#f5f6f7",
          fill_opacity: 100,
        },
      },
    ),
  );

  expect(warnings).toEqual([]);
  expect(scene.appState.currentItemRoughness).toBe(0);
  expect(scene.elements.every((el) => el.roughness === 0)).toBe(true);

  const byId = new Map(
    scene.elements.map((item) => [
      item.id,
      item,
    ]),
  );
  expect(byId.get("t1:dash")).toMatchObject({
    type: "rectangle",
    backgroundColor: "#fffcf2",
    strokeColor: "#bbbfc4",
    strokeStyle: "dashed",
    strokeWidth: 1,
    roundness: { type: 3 },
    groupIds: ["section:t1:dash"],
  });
  expect(byId.get("a1:child")).toMatchObject({
    type: "text",
    x: 120,
    y: 115,
    frameId: null,
    groupIds: ["section:t1:dash"],
  });
  expect(byId.get("t1:none")).toMatchObject({
    type: "rectangle",
    backgroundColor: "#f5f6f7",
    strokeColor: "transparent",
  });
  expect(byId.get("t1:dot")).toMatchObject({
    type: "rectangle",
    backgroundColor: "#f3f5fc",
    strokeColor: "#3370ff",
    strokeStyle: "dotted",
    strokeWidth: 2,
  });
  expect(byId.get("t1:dot:title")).toMatchObject({
    type: "text",
    text: "点状分区",
    groupIds: ["section:t1:dot"],
  });
  expect(byId.get("t1:solid")).toMatchObject({
    type: "rectangle",
    backgroundColor: "#fff3f0",
    strokeColor: "#bbbfc4",
    strokeStyle: "solid",
    strokeWidth: 1,
  });
  expect(byId.get("t1:titled-bg")).toMatchObject({
    type: "frame",
    name: "带底色分区",
  });
  expect(byId.get("t1:titled-bg:bg")).toMatchObject({
    type: "rectangle",
    frameId: "t1:titled-bg",
    strokeColor: "transparent",
    backgroundColor: "#f5f6f7",
  });
});

test("keeps untitled Feishu sections blank instead of inventing a default frame name", async () => {
  const { scene, warnings } = await convertFromLark(
    board(
      {
        id: "t1:empty",
        type: "section",
        x: 0,
        y: 0,
        width: 200,
        height: 150,
        z_index: 0,
        section: { title: "" },
      },
      {
        id: "t1:missing",
        type: "section",
        x: 240,
        y: 0,
        width: 200,
        height: 150,
        z_index: 1,
      },
    ),
  );

  expect(warnings).toEqual([]);
  expect(scene.elements).toMatchObject([
    { id: "t1:empty", type: "frame", name: "" },
    { id: "t1:missing", type: "frame", name: "" },
  ]);
});

test("converts free polyline, closed polygon, curve, elbowed arrow, and arrowhead styles", async () => {
  const { scene, warnings } = await convertFromLark(
    board(
      {
        id: "c1:poly",
        type: "connector",
        x: 80,
        y: 385,
        width: 272,
        height: 54,
        z_index: 1,
        connector: {
          shape: "polyline",
          start: { arrow_style: "none", position: { x: 80, y: 385 } },
          end: { arrow_style: "none", position: { x: 352, y: 439 } },
          turning_points: [
            { x: 85, y: 38 },
            { x: 165, y: 8 },
          ],
        },
        style: { border_color: "#5f3dc4", border_width: "medium" },
      },
      {
        id: "c1:closed",
        type: "connector",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        z_index: 2,
        connector: {
          shape: "polyline",
          start: { arrow_style: "none", position: { x: 0, y: 0 } },
          end: { arrow_style: "none", position: { x: 0, y: 0 } },
          turning_points: [
            { x: 100, y: 0 },
            { x: 50, y: 100 },
          ],
        },
      },
      {
        id: "c1:curve",
        type: "connector",
        x: 10,
        y: 10,
        width: 100,
        height: 50,
        z_index: 3,
        connector: {
          shape: "curve",
          start: {
            arrow_style: "empty_diamond_arrow",
            position: { x: 10, y: 10 },
          },
          end: {
            arrow_style: "custom_weird_arrow",
            position: { x: 110, y: 60 },
          },
        },
      },
      {
        id: "c1:elbow",
        type: "connector",
        x: 20,
        y: 20,
        width: 80,
        height: 40,
        z_index: 4,
        connector: {
          shape: "right_angled_polyline",
          start: { arrow_style: "triangle_arrow", position: { x: 20, y: 20 } },
          end: { arrow_style: "circle_arrow", position: { x: 100, y: 60 } },
        },
      },
    ),
  );

  expect(warnings).toEqual([
    "c1:curve: 'custom_weird_arrow' arrowhead approximated as arrow",
  ]);
  expect(scene.elements).toMatchObject([
    {
      id: "c1:poly",
      type: "line",
      x: 80,
      y: 385,
      width: 272,
      height: 54,
      strokeColor: "#5f3dc4",
      strokeWidth: 4,
      polygon: false,
      points: [
        [
          0,
          0,
        ],
        [
          85,
          38,
        ],
        [
          165,
          8,
        ],
        [
          272,
          54,
        ],
      ],
    },
    {
      id: "c1:closed",
      type: "line",
      polygon: true,
    },
    {
      id: "c1:curve",
      type: "arrow",
      roundness: { type: 2 },
      startArrowhead: "diamond_outline",
      endArrowhead: "arrow",
    },
    {
      id: "c1:elbow",
      type: "arrow",
      elbowed: true,
      startArrowhead: "triangle",
      endArrowhead: "circle",
    },
  ]);
});

test("converts sticky_note to stickynote and paint to freedraw", async () => {
  const { scene, warnings } = await convertFromLark(
    board(
      {
        id: "w1:1",
        type: "sticky_note",
        x: 630,
        y: 308,
        width: 250,
        height: 250,
        z_index: 1,
        sticky_note: { show_author_info: false, user_id: "ou_test" },
        style: {
          fill_color: "#fef1ce",
          fill_color_type: 0,
          fill_opacity: 100,
          theme_fill_color_code: 0,
        },
        text: {
          text: "继续跟进",
          font_size: 28,
          horizontal_align: "center",
          vertical_align: "mid",
          text_color: "#1e1e1e",
        },
      },
      {
        id: "y1:1",
        type: "paint",
        x: 90,
        y: 540,
        width: 20,
        height: 10,
        z_index: 2,
        paint: {
          type: "highlight",
          width: 6,
          color: "#087f5b",
          lines: [
            { x: 4, y: 0 },
            { x: 0, y: 10 },
            { x: 24, y: 8 },
          ],
        },
      },
    ),
  );

  expect(warnings).toEqual([]);
  expect(scene.elements).toMatchObject([
    {
      id: "w1:1",
      type: "stickynote",
      x: 630,
      y: 308,
      width: 250,
      height: 250,
      baseHeight: 250,
      backgroundColor: "#fef1ce",
      boundElements: [{ id: "w1:1:text", type: "text" }],
    },
    {
      id: "w1:1:text",
      type: "text",
      text: "继续跟进",
      fontSize: 28,
      baseFontSize: 28,
      containerId: "w1:1",
    },
    {
      id: "y1:1",
      type: "freedraw",
      x: 94,
      y: 540,
      width: 24,
      height: 10,
      strokeColor: "#087f5b",
      strokeWidth: 6,
      opacity: 50,
      points: [
        [
          0,
          0,
        ],
        [
          -4,
          10,
        ],
        [
          20,
          8,
        ],
      ],
    },
  ]);
});

test("converts Feishu svg nodes to embedded image/svg+xml elements and round-trips back", async () => {
  const rawSvgWithoutXmlns =
    '<svg width="48" height="48" viewBox="0 0 48 48"><circle cx="24" cy="24" r="20" fill="#ffc60a"/></svg>';
  const { scene, warnings } = await convertFromLark(
    board(
      {
        id: "p12:42",
        type: "svg",
        x: 10,
        y: 20,
        width: 26,
        height: 26,
        z_index: 1,
        style: { h_flip: true, v_flip: false, fill_opacity: 90 },
        svg: { key: "marker_1", svg_code: rawSvgWithoutXmlns, type: 114 },
        text: { text: "" },
      },
      {
        id: "p12:43",
        type: "svg",
        x: 60,
        y: 20,
        width: 26,
        height: 26,
        z_index: 2,
        svg: { key: "marker_1", svg_code: rawSvgWithoutXmlns, type: 114 },
      },
      {
        id: "p12:empty",
        type: "svg",
        x: 100,
        y: 20,
        width: 26,
        height: 26,
        z_index: 3,
        svg: { svg_code: "" },
      },
    ),
  );

  expect(warnings).toEqual(["p12:empty: skipped svg node without svg_code"]);
  expect(scene.elements).toHaveLength(2);
  const [
    first,
    second,
  ] = scene.elements;
  assert(first?.type === "image");
  assert(second?.type === "image");
  // Identical SVGs deduplicate into a single embedded file entry.
  expect(first.fileId).toBe(second.fileId);
  expect(Object.keys(scene.files)).toHaveLength(1);
  expect(first).toMatchObject({
    id: "p12:42",
    type: "image",
    x: 10,
    y: 20,
    width: 26,
    height: 26,
    opacity: 90,
    scale: [
      -1,
      1,
    ],
  });
  const file = scene.files[first.fileId];
  assert(file);
  expect(file.mimeType).toBe("image/svg+xml");
  expect(file.dataURL).toMatch(/^data:image\/svg\+xml;base64,/);
  expect(first.customData).toEqual({
    lark: {
      svg: {
        key: "marker_1",
        type: 114,
        fileId: first.fileId,
      },
    },
  });

  // Round-trip offline back to Feishu svg nodes, preserving key & type.
  const backToLark = await convert(scene);
  expect(backToLark.warnings).toEqual([]);
  expect(backToLark.payload.nodes).toMatchObject([
    {
      type: "svg",
      x: 10,
      y: 20,
      width: 26,
      height: 26,
      style: { h_flip: true, fill_opacity: 90 },
      svg: {
        key: "marker_1",
        type: 114,
        svg_code: expect.stringContaining('xmlns="http://www.w3.org/2000/svg"'),
      },
    },
    {
      type: "svg",
      x: 60,
      y: 20,
      width: 26,
      height: 26,
      svg: {
        key: "marker_1",
        type: 114,
        svg_code: expect.stringContaining('xmlns="http://www.w3.org/2000/svg"'),
      },
    },
  ]);

  // Replacing the image file invalidates stale customData.lark.svg key & type.
  const otherSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>';
  const replaced = {
    ...scene,
    elements: [
      {
        ...first,
        fileId: "replaced-file",
      },
    ],
    files: {
      "replaced-file": {
        id: "replaced-file",
        mimeType: "image/svg+xml",
        created: 1,
        dataURL: `data:image/svg+xml;base64,${Buffer.from(otherSvg, "utf8").toString("base64")}`,
      },
    },
  };
  const replacedBack = await convert(replaced);
  expect(replacedBack.payload.nodes[0]?.svg).toEqual({ svg_code: otherSvg });
});

test("round-trips locked state, extended composite_shape, nested styled sections, and frame backdrops", async () => {
  const { scene } = await convertFromLark(
    board(
      {
        id: "t1:outer",
        type: "section",
        x: 50,
        y: 60,
        width: 400,
        height: 220,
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
        id: "t1:inner",
        type: "section",
        parent_id: "t1:outer",
        x: 20,
        y: 30,
        width: 200,
        height: 100,
        z_index: 0,
        locked: true,
        section: { title: "内层虚线" },
        style: {
          border_style: "none",
          fill_color: "#f5f6f7",
          fill_opacity: 100,
        },
      },
      {
        id: "o1:cyl",
        type: "composite_shape",
        parent_id: "t1:inner",
        x: 15,
        y: 25,
        width: 80,
        height: 50,
        z_index: 0,
        locked: true,
        composite_shape: { type: "cylinder" },
        style: {
          border_style: "none",
          fill_color: "#d89a24",
          fill_opacity: 100,
        },
      },
      {
        id: "t1:titled",
        type: "section",
        x: 500,
        y: 60,
        width: 180,
        height: 120,
        z_index: 1,
        locked: true,
        section: { title: "常规带底色" },
        style: {
          border_style: "solid",
          border_width: "extra_narrow",
          fill_color: "#f3f5fc",
          fill_opacity: 100,
        },
      },
    ),
  );

  const byId = new Map(
    scene.elements.map((item) => [
      item.id,
      item,
    ]),
  );
  expect(byId.get("o1:cyl")?.customData).toEqual({
    lark: { shape: "cylinder" },
  });
  expect(byId.get("t1:outer")?.customData).toEqual({
    lark: { section: { groupId: "section:t1:outer" } },
  });
  expect(byId.get("t1:titled:bg")?.customData).toEqual({
    lark: { sectionBackdrop: true },
  });

  // Simulate editing the inner card title in Excalidraw before syncing back.
  const titleEl = byId.get("t1:inner:title");
  assert(titleEl?.type === "text");
  titleEl.text = "修改后标题";
  titleEl.originalText = "修改后标题";

  const back = await convert(scene);
  expect(back.warnings).toEqual([]);
  const backSections = back.payload.nodes.filter((n) => n.type === "section");
  expect(backSections).toHaveLength(3);
  expect(backSections).toMatchObject([
    {
      type: "section",
      locked: true,
      x: 50,
      y: 60,
      section: { title: "" },
      style: {
        border_style: "dash",
        border_width: "extra_narrow",
        fill_color: "#fffcf2",
      },
    },
    {
      type: "section",
      locked: true,
      parent_id: backSections[0]?.id,
      x: 20,
      y: 30,
      section: { title: "修改后标题" },
      style: {
        border_style: "none",
        fill_color: "#f5f6f7",
      },
    },
    {
      type: "section",
      locked: true,
      x: 500,
      y: 60,
      section: { title: "常规带底色" },
      style: {
        fill_color: "#f3f5fc",
      },
    },
  ]);
  for (const sec of backSections) {
    expect(sec.style).not.toHaveProperty("border_color");
  }
  const backShapes = back.payload.nodes.filter(
    (n) => n.type === "composite_shape",
  );
  // Backdrop rectangle was merged into section.style rather than emitted as a second shape.
  expect(backShapes).toHaveLength(1);
  expect(backShapes[0]).toMatchObject({
    type: "composite_shape",
    locked: true,
    parent_id: backSections[1]?.id,
    x: 15,
    y: 25,
    composite_shape: { type: "cylinder" },
    style: { border_style: "none", fill_color: "#d89a24" },
  });
});

test("embeds downloaded images online and skips images with warning offline", async () => {
  const imageBoard = board({
    id: "i1:1",
    type: "image",
    x: 100,
    y: 120,
    width: 320,
    height: 180,
    z_index: 1,
    image: { token: "tok1" },
  });

  const offline = await convertFromLark(imageBoard);
  expect(offline.scene.elements).toEqual([]);
  expect(offline.warnings).toEqual([
    "i1:1: skipped image node (offline mode cannot download Feishu media 'tok1')",
  ]);

  const online = await convertFromLark(imageBoard, {
    loadImage: async () => ({
      data: PNG_BYTES,
      contentType: "application/octet-stream",
    }),
  });
  expect(online.warnings).toEqual([]);
  expect(online.scene.elements).toMatchObject([
    {
      id: "i1:1",
      type: "image",
      x: 100,
      y: 120,
      width: 320,
      height: 180,
      scale: [
        1,
        1,
      ],
      crop: null,
      status: "saved",
    },
  ]);
  const [imageEl] = online.scene.elements;
  assert(imageEl?.type === "image");
  expect(online.scene.files[imageEl.fileId]).toMatchObject({
    id: imageEl.fileId,
    mimeType: "image/png",
    dataURL: `data:image/png;base64,${PNG_BASE64}`,
  });
});

test("skips unsupported Feishu node types with warnings and guards against cycles", async () => {
  const { scene, warnings } = await convertFromLark(
    board(
      { id: "m1", type: "mind_map", x: 0, y: 0, width: 100, height: 40 },
      { id: "tb1", type: "table", x: 50, y: 50, width: 200, height: 100 },
      {
        id: "tchild",
        type: "text_shape",
        parent_id: "tb1",
        x: 10,
        y: 15,
        width: 80,
        height: 25,
        text: { text: "单元格文字" },
      },
      {
        id: "cyc1",
        type: "text_shape",
        parent_id: "cyc2",
        x: 0,
        y: 0,
        text: { text: "A" },
      },
      {
        id: "cyc2",
        type: "text_shape",
        parent_id: "cyc1",
        x: 10,
        y: 0,
        text: { text: "B" },
      },
    ),
  );

  expect(warnings).toEqual([
    "cyc1: cyclic parent reference 'cyc2'; placed on canvas",
    "cyc2: cyclic parent reference 'cyc1'; placed on canvas",
    "m1: skipped unsupported node type 'mind_map'",
    "tb1: skipped unsupported node type 'table'",
  ]);
  expect(scene.elements).toMatchObject([
    { id: "tchild", type: "text", x: 60, y: 65, text: "单元格文字" },
    { id: "cyc1", type: "text", text: "A" },
    { id: "cyc2", type: "text", text: "B" },
  ]);
});

test("round-trips a multi-element scene through Feishu nodes and back", async () => {
  const original = {
    type: "excalidraw",
    version: 2,
    elements: [
      {
        id: "frame1",
        type: "frame",
        x: 50,
        y: 60,
        width: 240,
        height: 160,
        name: "阶段一",
      },
      {
        id: "rect1",
        type: "rectangle",
        x: 80,
        y: 90,
        width: 140,
        height: 70,
        frameId: "frame1",
        roundness: { type: 3 },
        strokeColor: "#1e1e1e",
        backgroundColor: "#d0ebff",
      },
      {
        id: "label1",
        type: "text",
        x: 100,
        y: 110,
        width: 60,
        height: 25,
        text: "入口",
        containerId: "rect1",
        frameId: "frame1",
      },
      {
        id: "rect2",
        type: "diamond",
        x: 360,
        y: 90,
        width: 100,
        height: 70,
        strokeColor: "#1e1e1e",
        backgroundColor: "#ffec99",
      },
      {
        id: "arrow1",
        type: "arrow",
        x: 220,
        y: 125,
        width: 140,
        height: 0,
        points: [
          [
            0,
            0,
          ],
          [
            140,
            0,
          ],
        ],
        startBinding: {
          elementId: "rect1",
          fixedPoint: [
            1,
            0.5,
          ],
        },
        endBinding: {
          elementId: "rect2",
          fixedPoint: [
            0,
            0.5,
          ],
        },
        endArrowhead: "triangle",
      },
    ],
  };

  const toLark1 = await convert(original);
  const backToExcalidraw = await convertFromLark(toLark1.payload);
  expect(backToExcalidraw.warnings).toEqual([]);

  const toLark2 = await convert(backToExcalidraw.scene);
  expect(toLark2.warnings).toEqual([]);
  expect(toLark2.payload.nodes).toMatchObject(
    toLark1.payload.nodes.map((node) => ({
      type: node.type,
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
    })),
  );
});
