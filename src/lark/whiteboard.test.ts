import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";

import type { RunLark } from "./client.js";
import {
  appendWhiteboardNodes,
  buildIdempotencyKey,
  createLarkTargetReader,
  createWhiteboard,
  downloadWhiteboardImage,
  queryWhiteboardNodes,
  stickyNoteAuthor,
  uploadWhiteboardImage,
} from "./whiteboard.js";

function ok(data: Record<string, unknown>) {
  return {
    status: 0,
    stdout: JSON.stringify({ ok: true, data }),
    stderr: "",
  };
}

describe("createLarkTargetReader", () => {
  it("verifies whiteboard theme via GET /open-apis/board/v1/whiteboards/:token/theme", async () => {
    const run = vi.fn<RunLark>().mockResolvedValue(ok({ theme: "default" }));
    const reader = createLarkTargetReader(run);

    await expect(reader.verifyWhiteboard("Board1")).resolves.toBeUndefined();
    expect(run).toHaveBeenCalledExactlyOnceWith([
      "api",
      "GET",
      "/open-apis/board/v1/whiteboards/Board1/theme",
      "--as",
      "user",
    ]);

    run.mockResolvedValueOnce(ok({}));
    await expect(reader.verifyWhiteboard("Board1")).rejects.toThrow(
      "verify the whiteboard token",
    );
  });

  it("resolves Wiki Docx ID and rejects mismatched or non-Docx Wiki nodes", async () => {
    const run = vi.fn<RunLark>().mockResolvedValue(
      ok({
        node: { node_token: "Wiki1", obj_type: "docx", obj_token: "Doc1" },
      }),
    );
    const reader = createLarkTargetReader(run);

    await expect(reader.getWikiDocxId("Wiki1")).resolves.toBe("Doc1");
    expect(run).toHaveBeenCalledExactlyOnceWith([
      "wiki",
      "spaces",
      "get_node",
      "--params",
      JSON.stringify({ token: "Wiki1" }),
      "--as",
      "user",
      "--format",
      "json",
    ]);

    for (const [
      data,
      pattern,
    ] of [
      [
        { node: { node_token: "Other", obj_type: "docx", obj_token: "Doc1" } },
        /Wiki node/,
      ],
      [
        { node: { node_token: "Wiki1", obj_type: "sheet", obj_token: "S1" } },
        /Docx/,
      ],
      [
        {
          node: { node_token: "Wiki1", obj_type: "docx", obj_token: "bad/id" },
        },
        /valid Wiki Docx ID/,
      ],
    ] as const) {
      run.mockResolvedValueOnce(ok(data));
      await expect(reader.getWikiDocxId("Wiki1")).rejects.toThrow(pattern);
    }
  });

  it("resolves Docx blocks and rejects malformed block or board tokens", async () => {
    const run = vi.fn<RunLark>().mockResolvedValue(
      ok({
        block: {
          block_id: "Block1",
          block_type: 43,
          board: { token: "Board1" },
        },
      }),
    );
    const reader = createLarkTargetReader(run);

    await expect(reader.getDocxBlock("Doc1", "Block1")).resolves.toEqual({
      blockType: 43,
      boardToken: "Board1",
    });
    expect(run).toHaveBeenCalledExactlyOnceWith([
      "api",
      "GET",
      "/open-apis/docx/v1/documents/Doc1/blocks/Block1",
      "--as",
      "user",
    ]);

    run.mockResolvedValueOnce(
      ok({ block: { block_id: "Block1", block_type: 2 } }),
    );
    await expect(reader.getDocxBlock("Doc1", "Block1")).resolves.toEqual({
      blockType: 2,
    });

    for (const block of [
      { block_id: "Other", block_type: 2 },
      { block_id: "Block1", block_type: "43" },
      { block_id: "Block1", block_type: 43 },
      { block_id: "Block1", block_type: 43, board: { token: "Board1\n" } },
    ]) {
      run.mockResolvedValueOnce(ok({ block }));
      await expect(reader.getDocxBlock("Doc1", "Block1")).rejects.toThrow();
    }
  });
});

describe("whiteboard operations", () => {
  it("createWhiteboard validates returned block_id and board token", async () => {
    const run = vi.fn<RunLark>().mockResolvedValue(
      ok({
        children: [
          {
            block_id: "Blk1",
            block_type: 43,
            board: { token: "Board1" },
          },
        ],
      }),
    );
    await expect(createWhiteboard(run, "Doc1", "key")).resolves.toEqual({
      blockId: "Blk1",
      token: "Board1",
    });

    for (const data of [
      { children: [] },
      { children: [{ block_id: "Blk1", block_type: 2 }] },
      {
        children: [
          { block_id: "Bad/Id", block_type: 43, board: { token: "B" } },
        ],
      },
    ]) {
      run.mockResolvedValueOnce(ok(data));
      await expect(createWhiteboard(run, "Doc1", "key")).rejects.toThrow(
        "new whiteboard block ID and token",
      );
    }
  });

  it("stickyNoteAuthor returns Open ID, wraps bad JSON, and surfaces stderr on failure", async () => {
    const run = vi.fn<RunLark>().mockResolvedValue({
      status: 0,
      stdout: JSON.stringify({ identities: { user: { openId: "ou_123" } } }),
      stderr: "",
    });
    await expect(stickyNoteAuthor(run)).resolves.toBe("ou_123");

    run.mockResolvedValueOnce({
      status: 0,
      stdout: "not-json",
      stderr: "",
    });
    await expect(stickyNoteAuthor(run)).rejects.toThrow(
      /lark-cli auth status returned invalid JSON/,
    );

    run.mockResolvedValueOnce({
      status: 1,
      stdout: "",
      stderr: "token expired\n",
    });
    await expect(stickyNoteAuthor(run)).rejects.toThrow(
      /signed-in lark-cli user.*token expired/,
    );
  });

  it("uploadWhiteboardImage, downloadWhiteboardImage, and queryWhiteboardNodes validate responses", async () => {
    const run = vi.fn<RunLark>();

    run.mockResolvedValueOnce(ok({ file_token: "tok1" }));
    await expect(
      uploadWhiteboardImage(run, "Board1", ".feishu-assets/img.png"),
    ).resolves.toBe("tok1");
    run.mockResolvedValueOnce(ok({}));
    await expect(
      uploadWhiteboardImage(run, "Board1", ".feishu-assets/img.png"),
    ).rejects.toThrow("file token");

    run.mockResolvedValueOnce(
      ok({ saved_path: "a/b.png", content_type: "image/png" }),
    );
    await expect(
      downloadWhiteboardImage(run, "tok1", "a/b.png"),
    ).resolves.toEqual({ savedPath: "a/b.png", contentType: "image/png" });
    run.mockResolvedValueOnce(ok({ saved_path: "a/b.png" }));
    await expect(
      downloadWhiteboardImage(run, "tok1", "a/b.png"),
    ).resolves.toEqual({ savedPath: "a/b.png" });
    run.mockResolvedValueOnce(ok({}));
    await expect(
      downloadWhiteboardImage(run, "tok1", "a/b.png"),
    ).rejects.toThrow("saved path");

    run.mockResolvedValueOnce(ok({ nodes: [{ id: "o1:1" }] }));
    await expect(queryWhiteboardNodes(run, "Board1")).resolves.toEqual({
      nodes: [{ id: "o1:1" }],
    });
    run.mockResolvedValueOnce(ok({ nodes: "bad" }));
    await expect(queryWhiteboardNodes(run, "Board1")).rejects.toThrow(
      "nodes array",
    );
  });

  it("buildIdempotencyKey is order-independent over asset keys and appendWhiteboardNodes uses stable UUIDv5", async () => {
    const a1 = new Map([
      [
        "i1:1",
        { suffix: ".png" as const, data: Buffer.from("aaa") },
      ],
      [
        "i1:2",
        { suffix: ".jpg" as const, data: Buffer.from("bbb") },
      ],
    ]);
    const a2 = new Map([
      [
        "i1:2",
        { suffix: ".jpg" as const, data: Buffer.from("bbb") },
      ],
      [
        "i1:1",
        { suffix: ".png" as const, data: Buffer.from("aaa") },
      ],
    ]);
    const k1 = buildIdempotencyKey('{"nodes":[]}', a1);
    const k2 = buildIdempotencyKey('{"nodes":[]}', a2);
    expect(k1).toBe(k2);

    const run = vi
      .fn<RunLark>()
      .mockResolvedValue({ status: 0, stdout: "", stderr: "" });
    await appendWhiteboardNodes(run, {
      token: "Board1",
      idempotencyKey: k1,
      nodesJson: '{"nodes":[]}',
    });
    const args = run.mock.calls[0]?.[0] ?? [];
    const tokenArg = args[args.indexOf("--idempotent-token") + 1];
    expect(tokenArg).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
