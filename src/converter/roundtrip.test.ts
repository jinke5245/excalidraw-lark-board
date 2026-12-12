import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";

import { convert, convertFromLark } from "./index.js";

const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==",
  "base64",
);

describe("bidirectional converter P0/P1 regressions", () => {
  it("preserves exact parent_id and local coordinates for frame -> card -> child AND card -> frame -> child", async () => {
    const board = {
      nodes: [
        // Case A: frame (outer) -> styled card (inner) -> child
        {
          id: "t1:outerFrame",
          type: "section",
          x: 100,
          y: 100,
          width: 400,
          height: 300,
          z_index: 0,
          section: { title: "Outer Frame" },
        },
        {
          id: "t1:innerCard",
          type: "section",
          parent_id: "t1:outerFrame",
          x: 40,
          y: 50,
          width: 260,
          height: 180,
          z_index: 1,
          section: { title: "" },
          style: { border_style: "dash", fill_color: "#fffcf2" },
        },
        {
          id: "o1:childA",
          type: "composite_shape",
          parent_id: "t1:innerCard",
          x: 20,
          y: 30,
          width: 100,
          height: 50,
          z_index: 0,
          composite_shape: { type: "rect" },
        },
        // Case B: styled card (outer) -> frame (inner) -> child
        {
          id: "t1:outerCard",
          type: "section",
          x: 600,
          y: 100,
          width: 400,
          height: 300,
          z_index: 2,
          section: { title: "Outer Card" },
          style: { border_style: "dot", fill_color: "#f3f5fc" },
        },
        {
          id: "t1:innerFrame",
          type: "section",
          parent_id: "t1:outerCard",
          x: 30,
          y: 40,
          width: 250,
          height: 160,
          z_index: 0,
          section: { title: "Inner Frame" },
        },
        {
          id: "o1:childB",
          type: "composite_shape",
          parent_id: "t1:innerFrame",
          x: 15,
          y: 25,
          width: 90,
          height: 45,
          z_index: 0,
          composite_shape: { type: "ellipse" },
        },
      ],
    };

    const exported = await convertFromLark(board);
    expect(exported.warnings).toEqual([]);

    const roundTripped = await convert(exported.scene);
    expect(roundTripped.warnings).toEqual([]);
    const nodes = roundTripped.payload.nodes;
    const sections = nodes.filter((n) => n.type === "section");
    const shapes = nodes.filter((n) => n.type === "composite_shape");

    const outerFrame = sections.find((n) => n.section?.title === "Outer Frame");
    const innerCard = sections.find((n) => n.section?.title === "");
    const childA = shapes.find((n) => n.composite_shape?.type === "rect");
    expect(innerCard?.parent_id).toBe(outerFrame?.id);
    expect(childA?.parent_id).toBe(innerCard?.id);
    expect(childA).toMatchObject({ x: 20, y: 30 });

    const outerCard = sections.find((n) => n.section?.title === "Outer Card");
    const innerFrame = sections.find((n) => n.section?.title === "Inner Frame");
    const childB = shapes.find((n) => n.composite_shape?.type === "ellipse");
    expect(innerFrame?.parent_id).toBe(outerCard?.id);
    expect(childB?.parent_id).toBe(innerFrame?.id);
    expect(childB).toMatchObject({ x: 15, y: 25 });
  });

  it("round-trips connector caption_position via bound text labelPosition and handles null safely", async () => {
    const board = {
      nodes: [
        {
          id: "c1:1",
          type: "connector",
          x: 0,
          y: 0,
          width: 200,
          height: 0,
          z_index: 1,
          connector: {
            shape: "straight",
            start: { arrow_style: "none", position: { x: 0, y: 0 } },
            end: { arrow_style: "line_arrow", position: { x: 200, y: 0 } },
            captions: { data: [{ text: "25%", font_size: 16 }] },
            caption_position: 0.25,
          },
        },
      ],
    };

    const exported = await convertFromLark(board);
    const label = exported.scene.elements.find((e) => e.type === "text");
    expect(label?.type === "text" && label.labelPosition).toBe(0.25);

    const roundTripped = await convert(exported.scene);
    expect(roundTripped.payload.nodes[0]?.connector?.caption_position).toBe(
      0.25,
    );

    // Excalidraw v2 fixtures frequently serialize `"labelPosition": null` on bound text.
    const sceneWithNullLabelPos = {
      type: "excalidraw",
      version: 2,
      elements: [
        {
          id: "a1",
          type: "arrow",
          x: 0,
          y: 0,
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
          endArrowhead: "arrow",
        },
        {
          id: "t1",
          type: "text",
          x: 40,
          y: -10,
          width: 20,
          height: 20,
          text: "Mid",
          containerId: "a1",
          labelPosition: null,
        },
      ],
    };
    const fromNull = await convert(sceneWithNullLabelPos);
    expect(fromNull.payload.nodes[0]?.connector?.caption_position).toBe(0.5);
  });

  it("round-trips rotated parent sections and their rotated children without doubling angles or shifting coordinates", async () => {
    const board = {
      nodes: [
        {
          id: "t1:rot",
          type: "section",
          x: 100,
          y: 100,
          width: 200,
          height: 100,
          angle: 90,
          z_index: 0,
          section: { title: "Rotated" },
        },
        {
          id: "o1:child",
          type: "composite_shape",
          parent_id: "t1:rot",
          x: 20,
          y: 10,
          width: 60,
          height: 40,
          angle: 30,
          z_index: 1,
          composite_shape: { type: "rect" },
        },
      ],
    };

    const exported = await convertFromLark(board);
    const roundTripped = await convert(exported.scene);
    const child = roundTripped.payload.nodes.find(
      (n) => n.type === "composite_shape",
    );
    expect(child?.x).toBeCloseTo(20, 6);
    expect(child?.y).toBeCloseTo(10, 6);
    expect(child?.angle).toBeCloseTo(30, 6);
  });

  it("rotates free connector endpoints, turning points, paint strokes, and card titles inside rotated containers", async () => {
    const board = {
      nodes: [
        {
          id: "t1:card",
          type: "section",
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          angle: 90,
          z_index: 0,
          section: { title: "Top" },
          style: { border_style: "dash", fill_color: "#fffcf2" },
        },
        {
          id: "c1:free",
          type: "connector",
          parent_id: "t1:card",
          x: 10,
          y: 20,
          width: 40,
          height: 0,
          z_index: 1,
          connector: {
            shape: "polyline",
            start: { arrow_style: "none", position: { x: 10, y: 20 } },
            end: { arrow_style: "line_arrow", position: { x: 50, y: 20 } },
            turning_points: [{ x: 20, y: 10 }],
          },
        },
        {
          id: "y1:stroke",
          type: "paint",
          parent_id: "t1:card",
          x: 10,
          y: 20,
          width: 40,
          height: 0,
          z_index: 2,
          paint: {
            type: "marker",
            width: 3,
            color: "#1e1e1e",
            lines: [
              { x: 0, y: 0 },
              { x: 40, y: 0 },
            ],
          },
        },
      ],
    };

    const { scene } = await convertFromLark(board);
    // Parent center is (50, 50), 90deg clockwise maps (x, y) -> (100 - y, x).
    // Local (10, 20) -> canvas (80, 10); local (50, 20) -> canvas (80, 50).
    const arrow = scene.elements.find((e) => e.type === "arrow");
    expect(arrow?.x).toBeCloseTo(80, 6);
    expect(arrow?.y).toBeCloseTo(10, 6);
    expect(arrow?.type === "arrow" && arrow.points[2]?.[0]).toBeCloseTo(0, 6);
    expect(arrow?.type === "arrow" && arrow.points[2]?.[1]).toBeCloseTo(40, 6);

    const stroke = scene.elements.find((e) => e.type === "freedraw");
    expect(stroke?.x).toBeCloseTo(80, 6);
    expect(stroke?.y).toBeCloseTo(10, 6);
    expect(stroke?.type === "freedraw" && stroke.points[1]?.[0]).toBeCloseTo(
      0,
      6,
    );
    expect(stroke?.type === "freedraw" && stroke.points[1]?.[1]).toBeCloseTo(
      40,
      6,
    );

    // Card title was above top edge (y < 0), after 90deg CW rotation it moves to the right of the card (x > 100).
    const title = scene.elements.find((e) => e.type === "text");
    expect(title).toBeDefined();
    expect((title?.x ?? 0) + (title?.width ?? 0) / 2).toBeGreaterThan(100);
  });

  it("exports svg text as grouped standalone text (not invalid image containerId) and round-trips back to svg.text", async () => {
    const board = {
      nodes: [
        {
          id: "p1:1",
          type: "svg",
          x: 10,
          y: 20,
          width: 60,
          height: 60,
          z_index: 1,
          svg: {
            svg_code:
              '<svg width="24" height="24"><circle cx="12" cy="12" r="10"/></svg>',
            key: "icon_star",
            type: 114,
          },
          text: { text: "P0", font_size: 14 },
        },
      ],
    };

    const exported = await convertFromLark(board);
    const img = exported.scene.elements.find((e) => e.type === "image");
    const label = exported.scene.elements.find((e) => e.type === "text");
    expect(label?.type === "text" && label.containerId).toBeNull();
    expect(label?.customData?.lark.svgTextFor).toBe(img?.id);

    const roundTripped = await convert(exported.scene);
    expect(roundTripped.payload.nodes).toHaveLength(1);
    expect(roundTripped.payload.nodes[0]).toMatchObject({
      type: "svg",
      svg: { key: "icon_star", type: 114 },
      text: { text: "P0", font_size: 14 },
    });
  });

  it("retains children under skipped nodes, caches duplicate image downloads, clamps sub-1px text, and validates single-node z_index & SVG markup", async () => {
    const loadImage = vi.fn().mockResolvedValue({
      data: PNG_BYTES,
      contentType: "application/octet-stream",
    });

    // Offline image skipped, but its child shape is still converted.
    const skippedParent = await convertFromLark({
      nodes: [
        {
          id: "i1:skip",
          type: "image",
          x: 10,
          y: 20,
          width: 100,
          height: 80,
          image: { token: "tok_offline" },
        },
        {
          id: "o1:child",
          type: "composite_shape",
          parent_id: "i1:skip",
          x: 5,
          y: 5,
          width: 40,
          height: 20,
          composite_shape: { type: "rect" },
        },
        {
          id: "a1:tiny",
          type: "text_shape",
          x: 0,
          y: 0,
          width: 0.4,
          height: 0.5,
          text: { text: "tiny" },
        },
        {
          id: "p1:badsvg",
          type: "svg",
          x: 0,
          y: 0,
          width: 20,
          height: 20,
          svg: { svg_code: "<div>not svg</div>" },
        },
      ],
    });
    expect(skippedParent.scene.elements.some((e) => e.id === "o1:child")).toBe(
      true,
    );
    const tiny = skippedParent.scene.elements.find((e) => e.id === "a1:tiny");
    expect(tiny?.width).toBe(1);
    expect(tiny?.height).toBe(1);
    expect(skippedParent.warnings).toContain(
      "p1:badsvg: skipped svg node with invalid SVG markup",
    );
    // Tiny text_shape round-trips cleanly back to Feishu.
    await expect(convert(skippedParent.scene)).resolves.toBeDefined();

    // Duplicate image.token triggers loadImage only once.
    const dupImages = await convertFromLark(
      {
        nodes: [
          {
            id: "i1:a",
            type: "image",
            x: 0,
            y: 0,
            width: 50,
            height: 50,
            image: { token: "same_tok" },
          },
          {
            id: "i1:b",
            type: "image",
            x: 60,
            y: 0,
            width: 50,
            height: 50,
            image: { token: "same_tok" },
          },
        ],
      },
      { loadImage },
    );
    expect(loadImage).toHaveBeenCalledOnce();
    expect(dupImages.scene.elements).toHaveLength(2);

    // Invalid z_index throws even on a single root node.
    await expect(
      convertFromLark({
        nodes: [
          {
            id: "o1:badz",
            type: "composite_shape",
            z_index: Number.NaN,
            composite_shape: { type: "rect" },
          },
        ],
      }),
    ).rejects.toThrow(/z_index/);
  });

  it("prevents duplicated card titles from hijacking the original section, warns on cyclic sections and polygon fill", async () => {
    const result = await convert({
      type: "excalidraw",
      version: 2,
      elements: [
        // Duplicated title in a different group appears BEFORE original title.
        {
          id: "dupTitle",
          type: "text",
          x: 0,
          y: 0,
          width: 40,
          height: 20,
          text: "Hijack",
          groupIds: ["section:other"],
          customData: { lark: { sectionTitleFor: "card1" } },
        },
        {
          id: "card1",
          type: "rectangle",
          x: 0,
          y: 30,
          width: 200,
          height: 100,
          groupIds: ["section:card1"],
          customData: { lark: { section: { groupId: "section:card1" } } },
        },
        {
          id: "realTitle",
          type: "text",
          x: 0,
          y: 10,
          width: 40,
          height: 20,
          originalText: "Real Title",
          groupIds: ["section:card1"],
          customData: { lark: { sectionTitleFor: "card1" } },
        },
        // Cyclic frames
        {
          id: "f1",
          type: "frame",
          x: 300,
          y: 0,
          width: 100,
          height: 100,
          frameId: "f2",
          name: "F1",
        },
        {
          id: "f2",
          type: "frame",
          x: 310,
          y: 10,
          width: 80,
          height: 80,
          frameId: "f1",
          name: "F2",
        },
        // Closed polygon line with fill
        {
          id: "poly",
          type: "line",
          x: 0,
          y: 200,
          width: 40,
          height: 40,
          polygon: true,
          backgroundColor: "#ff0000",
          points: [
            [
              0,
              0,
            ],
            [
              40,
              0,
            ],
            [
              20,
              40,
            ],
          ],
        },
      ],
    });

    const cardSection = result.payload.nodes.find(
      (n) => n.type === "section" && n.section?.title === "Real Title",
    );
    expect(cardSection).toBeDefined();
    expect(result.warnings).toContain(
      "f1: cyclic section parent 'f2'; placed on canvas",
    );
    expect(result.warnings).toContain(
      "poly: closed polygon fill is not preserved",
    );
    const polyNode = result.payload.nodes.find((n) => n.type === "connector");
    expect(polyNode?.connector?.turning_points).toHaveLength(2);
  });
});
