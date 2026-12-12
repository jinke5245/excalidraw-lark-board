import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import type { RasterAsset } from "../converter/index.js";
import {
  isRecord,
  parseLarkJson,
  requestLark,
  type LarkResult,
  type RunLark,
} from "./client.js";

/** Feishu Docx block type constant for embedded whiteboard blocks. */
export const BOARD_BLOCK_TYPE = 43;

const URL_NAMESPACE = Buffer.from("6ba7b8119dad11d180b400c04fd430c8", "hex");
const TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;

/** Returns true when `value` is a syntactically valid Feishu resource token. */
export function isLarkToken(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && TOKEN_PATTERN.test(value)
  );
}

/** Read-only Feishu lookups required by `resolveTarget` in `src/target/`. */
export interface TargetReader {
  verifyWhiteboard(token: string): Promise<void>;
  getWikiDocxId(wikiToken: string): Promise<string>;
  getDocxBlock(
    documentId: string,
    blockId: string,
  ): Promise<{ blockType: number; boardToken?: string }>;
}

/** Creates a `TargetReader` adapter backed by `lark-cli` read commands. */
export function createLarkTargetReader(run: RunLark): TargetReader {
  return {
    async verifyWhiteboard(token: string): Promise<void> {
      const { data } = await requestLark(run, [
        "api",
        "GET",
        `/open-apis/board/v1/whiteboards/${token}/theme`,
        "--as",
        "user",
      ]);
      if (data.theme === undefined || data.theme === null) {
        throw new Error("lark-cli could not verify the whiteboard token");
      }
    },

    async getWikiDocxId(wikiToken: string): Promise<string> {
      const { data } = await requestLark(run, [
        "wiki",
        "spaces",
        "get_node",
        "--params",
        JSON.stringify({ token: wikiToken }),
        "--as",
        "user",
        "--format",
        "json",
      ]);
      const node = isRecord(data.node) ? data.node : undefined;
      if (!node || ("node_token" in node && node.node_token !== wikiToken)) {
        throw new Error("lark-cli did not resolve the requested Wiki node");
      }
      if (node.obj_type !== "docx") {
        throw new Error("Wiki target must point to a Docx document");
      }
      if (!isLarkToken(node.obj_token)) {
        throw new Error("lark-cli did not return a valid Wiki Docx ID");
      }
      return node.obj_token;
    },

    async getDocxBlock(
      documentId: string,
      blockId: string,
    ): Promise<{ blockType: number; boardToken?: string }> {
      const { data } = await requestLark(run, [
        "api",
        "GET",
        `/open-apis/docx/v1/documents/${documentId}/blocks/${blockId}`,
        "--as",
        "user",
      ]);
      const block = isRecord(data.block) ? data.block : undefined;
      if (block?.block_id !== blockId || !Number.isInteger(block.block_type)) {
        throw new Error(
          "lark-cli did not resolve the requested Docx block anchor",
        );
      }
      const blockType = block.block_type as number;
      if (blockType === BOARD_BLOCK_TYPE) {
        const board = isRecord(block.board) ? block.board : undefined;
        const boardToken = board?.token;
        if (!isLarkToken(boardToken)) {
          throw new Error(
            "the anchored Docx board block has no valid whiteboard token",
          );
        }
        return { blockType, boardToken };
      }
      return { blockType };
    },
  };
}

function requestToken(name: string): string {
  const digest = createHash("sha1")
    .update(URL_NAMESPACE)
    .update(name, "utf8")
    .digest();
  digest[6] = (digest.readUInt8(6) & 0x0f) | 0x50;
  digest[8] = (digest.readUInt8(8) & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

/** Builds a deterministic idempotency key from converted nodes JSON and raster asset digests. */
export function buildIdempotencyKey(
  nodesJson: string,
  assets: ReadonlyMap<string, RasterAsset>,
): string {
  if (assets.size === 0) return nodesJson;
  const sortedEntries = [...assets.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const hashedAssets = Object.fromEntries(
    sortedEntries.map(
      ([
        id,
        { data },
      ]) => [
        id,
        createHash("sha256").update(data).digest("hex"),
      ],
    ),
  );
  return nodesJson + JSON.stringify(hashedAssets);
}

/** Appends a whiteboard block at the end of a Docx document and returns both IDs. */
export async function createWhiteboard(
  run: RunLark,
  documentId: string,
  idempotencyKey: string,
) {
  const clientToken = requestToken(
    `feishu-document-board:${documentId}:${idempotencyKey}`,
  );
  const { data } = await requestLark(run, [
    "api",
    "POST",
    `/open-apis/docx/v1/documents/${documentId}/blocks/${documentId}/children`,
    "--params",
    JSON.stringify({ client_token: clientToken }),
    "--data",
    JSON.stringify({
      index: -1,
      children: [{ block_type: BOARD_BLOCK_TYPE, board: {} }],
    }),
    "--as",
    "user",
    "--format",
    "json",
  ]);
  const children: unknown = data.children;
  if (Array.isArray(children) && children.length === 1) {
    const [block] = children as unknown[];
    if (
      isRecord(block) &&
      block.block_type === BOARD_BLOCK_TYPE &&
      isRecord(block.board)
    ) {
      const { block_id: blockId } = block;
      const { token } = block.board;
      if (isLarkToken(blockId) && isLarkToken(token)) {
        return { blockId, token };
      }
    }
  }
  throw new Error(
    "document response did not return the new whiteboard block ID and token",
  );
}

/** Returns the signed-in user's Open ID required for native sticky notes. */
export async function stickyNoteAuthor(run: RunLark): Promise<string> {
  const status = await run([
    "auth",
    "status",
    "--json",
  ]);
  if (status.status === 0) {
    const value = parseLarkJson(status.stdout, "lark-cli auth status");
    if (
      isRecord(value) &&
      isRecord(value.identities) &&
      isRecord(value.identities.user)
    ) {
      const { openId } = value.identities.user;
      if (typeof openId === "string" && openId.startsWith("ou_")) return openId;
    }
  }
  const detail = [
    status.stderr.trim(),
    status.status !== 0 ? status.stdout.trim() : "",
  ]
    .filter(Boolean)
    .join("\n");
  throw new Error(
    detail
      ? `sticky notes require a signed-in lark-cli user with an Open ID (${detail})`
      : "sticky notes require a signed-in lark-cli user with an Open ID",
  );
}

/** Uploads a local image path relative to the working directory and returns its media token. */
export async function uploadWhiteboardImage(
  run: RunLark,
  token: string,
  filename: string,
): Promise<string> {
  const { data } = await requestLark(run, [
    "docs",
    "+media-upload",
    "--as",
    "user",
    "--parent-type",
    "whiteboard",
    "--parent-node",
    token,
    "--file",
    filename,
    "--format",
    "json",
  ]);
  if (typeof data.file_token !== "string" || !data.file_token) {
    throw new Error("image upload did not return a file token");
  }
  return data.file_token;
}

/** Downloads a Feishu whiteboard image to a path relative to the working directory. */
export async function downloadWhiteboardImage(
  run: RunLark,
  fileToken: string,
  outputPath: string,
): Promise<{ savedPath: string; contentType?: string }> {
  const { data } = await requestLark(run, [
    "docs",
    "+media-download",
    "--token",
    fileToken,
    "--type",
    "media",
    "--output",
    outputPath,
    "--overwrite",
    "--as",
    "user",
    "--format",
    "json",
  ]);
  if (typeof data.saved_path !== "string" || !data.saved_path) {
    throw new Error("image download did not return a saved path");
  }
  return {
    savedPath: data.saved_path,
    ...(typeof data.content_type === "string" && data.content_type
      ? { contentType: data.content_type }
      : {}),
  };
}

/** Queries raw whiteboard nodes using the signed-in Lark CLI user. */
export async function queryWhiteboardNodes(
  run: RunLark,
  token: string,
): Promise<{ nodes: unknown[] }> {
  const { data } = await requestLark(run, [
    "whiteboard",
    "+query",
    "--whiteboard-token",
    token,
    "--output_as",
    "raw",
    "--as",
    "user",
    "--format",
    "json",
  ]);
  if (!Array.isArray(data.nodes)) {
    throw new Error("whiteboard query did not return a nodes array");
  }
  return { nodes: data.nodes };
}

/** Options for appending raw whiteboard nodes with retry idempotency. */
export interface AppendWhiteboardNodesOptions {
  token: string;
  idempotencyKey: string;
  nodesJson: string;
}

/** Appends raw nodes using a stable request token and returns the underlying CLI status. */
export function appendWhiteboardNodes(
  run: RunLark,
  options: AppendWhiteboardNodesOptions,
): Promise<LarkResult> {
  const idempotentToken = requestToken(
    `feishu-whiteboard:${options.token}:${options.idempotencyKey}`,
  );
  return run(
    [
      "whiteboard",
      "+update",
      "--whiteboard-token",
      options.token,
      "--source",
      "-",
      "--input_format",
      "raw",
      "--idempotent-token",
      idempotentToken,
      "--as",
      "user",
    ],
    options.nodesJson,
  );
}
