import { describe, expect, it, vi } from "vitest";

import type { TargetReader } from "../lark/whiteboard.js";
import { formatWhiteboardUrl, parseLocation, resolveTarget } from "./index.js";

function createReader(overrides: Partial<TargetReader> = {}): {
  reader: TargetReader;
  verifyWhiteboard: ReturnType<typeof vi.fn>;
  getWikiDocxId: ReturnType<typeof vi.fn>;
  getDocxBlock: ReturnType<typeof vi.fn>;
} {
  const verifyWhiteboard = vi
    .fn<TargetReader["verifyWhiteboard"]>()
    .mockResolvedValue(undefined);
  const getWikiDocxId = vi
    .fn<TargetReader["getWikiDocxId"]>()
    .mockResolvedValue("Doc1");
  const getDocxBlock = vi
    .fn<TargetReader["getDocxBlock"]>()
    .mockResolvedValue({ blockType: 43, boardToken: "Board1" });
  const reader: TargetReader = {
    verifyWhiteboard: overrides.verifyWhiteboard ?? verifyWhiteboard,
    getWikiDocxId: overrides.getWikiDocxId ?? getWikiDocxId,
    getDocxBlock: overrides.getDocxBlock ?? getDocxBlock,
  };
  return { reader, verifyWhiteboard, getWikiDocxId, getDocxBlock };
}

describe("parseLocation", () => {
  it("classifies HTTPS URLs and local paths and rejects plain HTTP, empty, and whitespace-padded URLs", () => {
    expect(parseLocation("https://my.feishu.cn/board/Board1")).toEqual({
      kind: "url",
      url: "https://my.feishu.cn/board/Board1",
    });
    expect(parseLocation("HTTPS://my.feishu.cn/docx/Doc1")).toEqual({
      kind: "url",
      url: "HTTPS://my.feishu.cn/docx/Doc1",
    });
    expect(parseLocation("./scene.excalidraw")).toEqual({
      kind: "file",
      path: "./scene.excalidraw",
    });
    expect(parseLocation("/tmp/nodes.json")).toEqual({
      kind: "file",
      path: "/tmp/nodes.json",
    });
    expect(() => parseLocation("http://my.feishu.cn/board/Board1")).toThrow(
      "HTTPS",
    );
    expect(() => parseLocation("")).toThrow("empty");
    expect(() => parseLocation(" https://my.feishu.cn/board/Board1")).toThrow(
      "whitespace",
    );
  });
});

describe("formatWhiteboardUrl", () => {
  it("replaces fragment and strips stale block query parameters so printed URLs never self-conflict", () => {
    expect(
      formatWhiteboardUrl(
        "https://my.feishu.cn/docx/Doc1?from=copy&blockId=Text1&blockType=sheet&blockToken=Sheet1&openbrd=1#OldAnchor",
        "NewBoard1",
      ),
    ).toBe("https://my.feishu.cn/docx/Doc1?from=copy#NewBoard1");

    expect(
      formatWhiteboardUrl("https://my.feishu.cn/wiki/Wiki1", "BoardBlock1"),
    ).toBe("https://my.feishu.cn/wiki/Wiki1#BoardBlock1");
  });
});

describe("resolveTarget", () => {
  it("uses the document ID in a plain Docx link without network calls", async () => {
    const { reader, verifyWhiteboard, getWikiDocxId, getDocxBlock } =
      createReader();

    for (const host of [
      "feishu.cn",
      "my.feishu.cn",
      "org.sg.larksuite.com",
      "org.larkoffice.com",
    ]) {
      await expect(
        resolveTarget(`https://${host}/docx/Doc1?from=copy`, reader),
      ).resolves.toEqual({ documentId: "Doc1" });
    }

    await expect(
      resolveTarget("HTTPS://my.feishu.cn:443/docx/Doc1/", reader),
    ).resolves.toEqual({ documentId: "Doc1" });
    expect(verifyWhiteboard).not.toHaveBeenCalled();
    expect(getWikiDocxId).not.toHaveBeenCalled();
    expect(getDocxBlock).not.toHaveBeenCalled();
  });

  it.each([
    "board",
    "whiteboard",
  ])("verifies the token in a %s route", async (resource) => {
    const { reader, verifyWhiteboard } = createReader();

    await expect(
      resolveTarget(`https://my.feishu.cn/${resource}/Board1/`, reader),
    ).resolves.toEqual({ boardToken: "Board1" });
    expect(verifyWhiteboard).toHaveBeenCalledExactlyOnceWith("Board1");
  });

  it("propagates verification errors on direct board links", async () => {
    const { reader } = createReader({
      verifyWhiteboard: vi
        .fn()
        .mockRejectedValue(new Error("permission denied")),
    });

    await expect(
      resolveTarget("https://my.feishu.cn/board/Board1", reader),
    ).rejects.toThrow("permission denied");
  });

  it("uses the board token returned for a Docx board anchor", async () => {
    const { reader, getDocxBlock } = createReader();

    await expect(
      resolveTarget("https://my.feishu.cn/docx/Doc1#Block1", reader),
    ).resolves.toEqual({ boardToken: "Board1" });
    expect(getDocxBlock).toHaveBeenCalledExactlyOnceWith("Doc1", "Block1");
  });

  it("resolves the original Docx ID before looking up a Wiki board anchor", async () => {
    const { reader, getWikiDocxId, getDocxBlock } = createReader();

    await expect(
      resolveTarget("https://my.feishu.cn/wiki/Wiki1?from=copy#Block1", reader),
    ).resolves.toEqual({ boardToken: "Board1" });
    expect(getWikiDocxId).toHaveBeenCalledExactlyOnceWith("Wiki1");
    expect(getDocxBlock).toHaveBeenCalledExactlyOnceWith("Doc1", "Block1");
  });

  it("verifies blockToken directly when present for a whiteboard in a Wiki or Docx link", async () => {
    const { reader, verifyWhiteboard, getWikiDocxId } = createReader();

    await expect(
      resolveTarget(
        "https://my.feishu.cn/wiki/Wiki1?openbrd=1&doc_app_id=501&blockId=Block1&blockType=whiteboard&blockToken=Board1#Block1",
        reader,
      ),
    ).resolves.toEqual({ boardToken: "Board1" });
    expect(verifyWhiteboard).toHaveBeenCalledExactlyOnceWith("Board1");
    expect(getWikiDocxId).not.toHaveBeenCalled();

    // blockToken without blockType also verifies directly.
    verifyWhiteboard.mockClear();
    await expect(
      resolveTarget("https://my.feishu.cn/docx/Doc1?blockToken=Board2", reader),
    ).resolves.toEqual({ boardToken: "Board2" });
    expect(verifyWhiteboard).toHaveBeenCalledExactlyOnceWith("Board2");
  });

  it("ignores blockToken for non-whiteboard blockType values", async () => {
    const { reader, verifyWhiteboard } = createReader();

    await expect(
      resolveTarget(
        "https://my.feishu.cn/docx/Doc1?blockType=sheet&blockToken=Sheet1",
        reader,
      ),
    ).resolves.toEqual({ documentId: "Doc1" });
    expect(verifyWhiteboard).not.toHaveBeenCalled();
  });

  it("resolves blockId from query parameters when no fragment is present", async () => {
    const { reader, getDocxBlock } = createReader();

    await expect(
      resolveTarget("https://my.feishu.cn/docx/Doc1?blockId=Block1", reader),
    ).resolves.toEqual({ boardToken: "Board1" });
    expect(getDocxBlock).toHaveBeenCalledExactlyOnceWith("Doc1", "Block1");
  });

  it("rejects conflicting, duplicate, or malformed blockId/blockType/blockToken parameters", async () => {
    const { reader, verifyWhiteboard, getWikiDocxId, getDocxBlock } =
      createReader();

    for (const url of [
      "https://my.feishu.cn/docx/Doc1?blockId=Block1#Block2",
      "https://my.feishu.cn/docx/Doc1?blockId=Bad%2FId",
      "https://my.feishu.cn/docx/Doc1?blockType=whiteboard&blockToken=Bad%2FToken",
      "https://my.feishu.cn/docx/Doc1?blockId=Block1&blockId=Block2",
      "https://my.feishu.cn/docx/Doc1?blockToken=Board1&blockToken=Board2",
      "https://my.feishu.cn/docx/Doc1?blockType=whiteboard&blockType=sheet&blockToken=Board1",
    ]) {
      await expect(resolveTarget(url, reader)).rejects.toThrow();
    }
    expect(verifyWhiteboard).not.toHaveBeenCalled();
    expect(getWikiDocxId).not.toHaveBeenCalled();
    expect(getDocxBlock).not.toHaveBeenCalled();
  });

  it("uses the document for confirmed text blocks and share anchors", async () => {
    const { reader, getDocxBlock } = createReader({
      getDocxBlock: vi.fn().mockResolvedValue({ blockType: 2 }),
    });

    await expect(
      resolveTarget("https://my.feishu.cn/docx/Doc1#Text1", reader),
    ).resolves.toEqual({ documentId: "Doc1" });
    expect(reader.getDocxBlock).toHaveBeenCalledOnce();
    getDocxBlock.mockClear();

    for (const anchor of [
      "share",
      "share-Selection1",
    ]) {
      await expect(
        resolveTarget(`https://my.feishu.cn/docx/Doc1#${anchor}`, reader),
      ).resolves.toEqual({ documentId: "Doc1" });
    }
    expect(reader.getDocxBlock).toHaveBeenCalledOnce();
  });

  it("rejects ASCII/C1 controls and Unicode whitespace before calling the reader", async () => {
    const { reader, verifyWhiteboard, getWikiDocxId, getDocxBlock } =
      createReader();
    for (const character of [
      "\u0000",
      "\u001f",
      "\u007f",
      "\u0080",
      "\u0085",
      "\u009f",
      "\u202f",
    ]) {
      const url = "https://my.feishu.cn/wiki/Wiki1?value=" + character;
      await expect(resolveTarget(url, reader)).rejects.toThrow(
        "invalid whitespace or control character",
      );
    }
    expect(verifyWhiteboard).not.toHaveBeenCalled();
    expect(getWikiDocxId).not.toHaveBeenCalled();
    expect(getDocxBlock).not.toHaveBeenCalled();
  });

  it.each([
    "http://my.feishu.cn/docx/Doc1",
    "https://my.feishu.cn.evil.example/docx/Doc1",
    "https://notfeishu.cn/docx/Doc1",
    "https://reader@my.feishu.cn/docx/Doc1",
    "https://my.feishu.cn:8443/docx/Doc1",
    "https://my.feishu.cn:0443/docx/Doc1",
    "https://my.feishu.cn/base/Base1",
    "https://my.feishu.cn/board/share/Share1",
    "https://my.feishu.cn/docx/Doc1/extra",
    "https://my.feishu.cn/docx/%2FDoc1",
    "https://my.feishu.cn/docx/Doc1#invalid%2Fanchor",
    "https://my.feishu.cn/board/Board1#invalid%2Fanchor",
    "https://my.feishu.cn/extra/../docx/Doc1",
    "https://my.feishu.cn\\docx\\Doc1",
    "https://my.feishu.cn/docx/Doc1?query=\t",
  ])("rejects invalid link %j before calling the reader", async (url) => {
    const { reader, verifyWhiteboard, getWikiDocxId, getDocxBlock } =
      createReader();
    await expect(resolveTarget(url, reader)).rejects.toThrow();
    expect(verifyWhiteboard).not.toHaveBeenCalled();
    expect(getWikiDocxId).not.toHaveBeenCalled();
    expect(getDocxBlock).not.toHaveBeenCalled();
  });
});
