import {
  BOARD_BLOCK_TYPE,
  isLarkToken,
  type TargetReader,
} from "../lark/whiteboard.js";

const HOST =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*(?:feishu\.cn|larksuite\.com|larkoffice\.com)(?::443)?$/i;
const ROUTE = /^\/(docx|wiki|board|whiteboard)\/([A-Za-z0-9_-]+)\/?$/;
const SHARE_ANCHOR = /^share(?:-[A-Za-z0-9_-]+)?$/;
const INVALID_URL_CHARS = /[\p{Control}\p{White_Space}]/u;

/** A verified whiteboard token or a Docx document ID. */
export type Target =
  | { boardToken: string; documentId?: never }
  | { documentId: string; boardToken?: never };

/** A CLI input or output location classified as a remote HTTPS URL or local file path. */
export type Location =
  { kind: "url"; url: string } | { kind: "file"; path: string };

/** Parsed structural parts of a validated Feishu/Lark target URL. */
export interface ParsedFeishuUrl {
  resource: "docx" | "wiki" | "board" | "whiteboard";
  token: string;
  blockId: string;
  blockType: string | null;
  blockToken: string;
}

/** Distinguishes HTTPS remote URLs from local file paths and rejects invalid/HTTP URLs. */
export function parseLocation(value: string): Location {
  if (value.length === 0) {
    throw new Error("location path or URL must not be empty");
  }
  const trimmed = value.trim();
  if (/^https:\/\//i.test(value)) return { kind: "url", url: value };
  if (/^http:\/\//i.test(value)) {
    throw new Error("remote URL must use HTTPS");
  }
  if (/^https?:\/\//i.test(trimmed)) {
    throw new Error(
      "invalid whitespace or control character in Feishu target URL",
    );
  }
  return { kind: "file", path: value };
}

function singleQueryParam(query: URLSearchParams, name: string): string | null {
  const values = query.getAll(name);
  if (values.length === 0) return null;
  if (values.length > 1) {
    throw new Error(`duplicate Feishu ${name} parameter`);
  }
  return values[0] ?? null;
}

/** Purely validates and parses a Feishu Docx, Wiki, or whiteboard URL without network I/O. */
export function parseFeishuUrl(value: string): ParsedFeishuUrl {
  if (INVALID_URL_CHARS.test(value)) {
    throw new Error(
      "invalid whitespace or control character in Feishu target URL",
    );
  }

  // Check the supplied path and authority before URL normalization can change them.
  const url = /^https:\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(
    value,
  );
  if (!url?.[1] || !HOST.test(url[1])) {
    throw new Error(
      "target must be an HTTPS Feishu or Lark URL without credentials",
    );
  }

  const route = ROUTE.exec(url[2] ?? "");
  const resource = route?.[1] as ParsedFeishuUrl["resource"] | undefined;
  const token = route?.[2];
  if (!resource || !token) {
    throw new Error("expected a Feishu Docx, Wiki, or whiteboard link");
  }

  const query = new URLSearchParams(url[3] ?? "");
  const anchor = url[4] ?? "";
  const anchorBlockId = SHARE_ANCHOR.test(anchor) ? "" : anchor;
  if (anchorBlockId && !isLarkToken(anchorBlockId)) {
    throw new Error("invalid Feishu block anchor");
  }

  const queryBlockId = singleQueryParam(query, "blockId") ?? "";
  if (queryBlockId && !isLarkToken(queryBlockId)) {
    throw new Error("invalid Feishu blockId parameter");
  }
  if (anchorBlockId && queryBlockId && anchorBlockId !== queryBlockId) {
    throw new Error("conflicting Feishu blockId in query and fragment");
  }
  const blockId = anchorBlockId || queryBlockId;

  const blockType = singleQueryParam(query, "blockType");
  const blockToken = singleQueryParam(query, "blockToken") ?? "";
  if (blockToken && !isLarkToken(blockToken)) {
    throw new Error("invalid Feishu blockToken parameter");
  }

  return { resource, token, blockId, blockType, blockToken };
}

/**
 * Formats a canonical Feishu document URL anchored to a newly created whiteboard
 * block, stripping stale block query parameters so the printed URL never self-conflicts.
 */
export function formatWhiteboardUrl(baseUrl: string, blockId: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.delete("blockId");
  parsed.searchParams.delete("blockType");
  parsed.searchParams.delete("blockToken");
  parsed.searchParams.delete("openbrd");
  parsed.hash = blockId;
  return parsed.toString();
}

/**
 * Resolves a Feishu or Lark URL without modifying the resource.
 * @param value The supplied document, Wiki, or whiteboard URL.
 * @param reader Read-only Feishu lookup adapter used to verify the target.
 * @returns The existing whiteboard token or the Docx document ID.
 * @throws If the URL is invalid or its anchored resource cannot be verified.
 */
export async function resolveTarget(
  value: string,
  reader: TargetReader,
): Promise<Target> {
  const { resource, token, blockId, blockType, blockToken } =
    parseFeishuUrl(value);

  if (resource === "board" || resource === "whiteboard") {
    await reader.verifyWhiteboard(token);
    return { boardToken: token };
  }

  if (blockToken && (blockType === null || blockType === "whiteboard")) {
    await reader.verifyWhiteboard(blockToken);
    return { boardToken: blockToken };
  }

  const documentId =
    resource === "wiki" ? await reader.getWikiDocxId(token) : token;

  if (blockId) {
    const block = await reader.getDocxBlock(documentId, blockId);
    if (block.blockType === BOARD_BLOCK_TYPE && block.boardToken) {
      return { boardToken: block.boardToken };
    }
  }

  return { documentId };
}
