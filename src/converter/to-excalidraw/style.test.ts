import { describe, expect, it } from "vitest";

import {
  classifySection,
  estimateTextBox,
  extractRichText,
  mapArrowhead,
  resolveNodeStyle,
  resolveText,
} from "./style.js";

describe("to-excalidraw/style", () => {
  it("classifies sections case-insensitively and honors theme_border_color_code", () => {
    // Uppercase default border with title stays a frame.
    expect(
      classifySection({
        section: { title: "Header" },
        style: { border_color: "#BBBFC4", border_style: "solid" },
      }).kind,
    ).toBe("frame");

    // Non-default theme border color classifies as a styled card.
    const themed = classifySection({
      section: { title: "Blue Box" },
      style: { theme_border_color_code: 2 },
    });
    expect(themed.kind).toBe("card");
    expect(themed.style.strokeColor).toBe("#3370ff");
  });

  it("handles border_opacity=0, fill_opacity=0, and theme palettes in resolveNodeStyle", () => {
    const noBorder = resolveNodeStyle({
      border_color: "#112233",
      border_opacity: 0,
      theme_fill_color_code: 3,
      fill_opacity: 80,
    });
    expect(noBorder).toMatchObject({
      strokeColor: "transparent",
      backgroundColor: "#d0ebff",
      opacity: 80,
    });

    const noFill = resolveNodeStyle({
      border_color: "#112233",
      border_opacity: 60,
      fill_color: "#ff0000",
      fill_opacity: 0,
    });
    expect(noFill).toMatchObject({
      strokeColor: "#112233",
      backgroundColor: "transparent",
      opacity: 60,
    });
  });

  it("falls back to default fontSize when font_size is 0", () => {
    expect(resolveText({ text: "Hi", font_size: 0 }, true)?.fontSize).toBe(16);
    expect(resolveText({ text: "Hi", font_size: 0 }, false)?.fontSize).toBe(20);
  });

  it("handles rich_text empty paragraphs, link herf fallback, mentions, and multi-link suppression", () => {
    expect(
      extractRichText({
        paragraphs: [
          { elements: [] },
          { elements: [] },
        ],
      }),
    ).toEqual({ text: "", link: null });

    expect(
      extractRichText({
        paragraphs: [
          {
            elements: [
              { link_element: { herf: "https://example.com/a" } },
              { text_element: { text: " " } },
              { mention_user_element: { user_id: "ou_1" } },
            ],
          },
        ],
      }),
    ).toEqual({
      text: "https://example.com/a @ou_1",
      link: "https://example.com/a",
    });

    // Multiple distinct links suppress single-element hyperlink.
    expect(
      extractRichText({
        paragraphs: [
          {
            elements: [
              { link_element: { text: "A", herf: "https://example.com/a" } },
              {
                mention_doc_element: {
                  doc_url: "https://my.feishu.cn/docx/D1",
                },
              },
            ],
          },
        ],
      }),
    ).toEqual({
      text: "Ahttps://my.feishu.cn/docx/D1",
      link: null,
    });
  });

  it("maps ER cardinality arrowheads and warns on unknown styles", () => {
    const warnings: string[] = [];
    expect(mapArrowhead("single_arrow", "c1", warnings)).toBe(
      "cardinality_one",
    );
    expect(mapArrowhead("zero_or_multi_arrow", "c1", warnings)).toBe(
      "cardinality_zero_or_many",
    );
    expect(mapArrowhead("x_arrow", "c1", warnings)).toBe("arrow");
    expect(warnings).toEqual(["c1: 'x_arrow' arrowhead approximated as arrow"]);
  });

  it("estimates wider boxes for CJK text and wraps lines when maxWidth is set", () => {
    const ascii = estimateTextBox("hello", 20);
    const cjk = estimateTextBox("你好世界啊", 20);
    expect(cjk.width).toBeGreaterThan(ascii.width);

    const wrapped = estimateTextBox("这是一个非常长的测试文本行", 20, 80);
    expect(wrapped.width).toBeLessThanOrEqual(80);
    expect(wrapped.height).toBeGreaterThan(25);
  });
});
