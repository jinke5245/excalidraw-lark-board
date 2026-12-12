import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { convert } from "../converter/index.js";
import type { BoardNode, RasterAsset } from "../converter/index.js";
import { type RunLark } from "../lark/client.js";
import {
  appendWhiteboardNodes,
  buildIdempotencyKey,
  createLarkTargetReader,
  createWhiteboard,
  stickyNoteAuthor,
  uploadWhiteboardImage,
} from "../lark/whiteboard.js";
import {
  formatWhiteboardUrl,
  parseFeishuUrl,
  parseLocation,
  resolveTarget,
} from "../target/index.js";
import {
  checkOutput,
  createWorkspaceTempDir,
  emitWarnings,
  ensureTrailingNewline,
  readJsonFile,
  writeOutput,
  type CliDependencies,
} from "./io.js";

/** Options for the `to-lark` subcommand. */
export interface ToLarkOptions {
  input: string;
  output?: string;
}

async function uploadAssets(
  nodes: BoardNode[],
  assets: Map<string, RasterAsset>,
  token: string,
  runLark: RunLark,
  cwd: string,
) {
  const temp = createWorkspaceTempDir(cwd);
  try {
    const dir = await temp.getDir();
    let count = 0;
    for (const node of nodes) {
      const asset = assets.get(node.id);
      if (!asset) continue;
      count += 1;
      const file = join(dir, `image-${count}${asset.suffix}`);
      await writeFile(file, asset.data);
      const fileToken = await uploadWhiteboardImage(
        runLark,
        token,
        temp.relativePath(file),
      );
      node.image = { token: fileToken };
    }
  } finally {
    await temp.cleanup();
  }
}

/** Converts an Excalidraw v2 scene file into Feishu nodes JSON or imports it into Feishu. */
export async function runToLark(
  options: ToLarkOptions,
  dependencies: CliDependencies,
): Promise<number> {
  const { runLark, stdout, stderr, cwd = process.cwd() } = dependencies;
  const inputLocation = parseLocation(options.input);
  if (inputLocation.kind === "url") {
    throw new Error("remote input URLs are not supported by to-lark");
  }

  const outputLocation =
    options.output === undefined ? undefined : parseLocation(options.output);
  if (outputLocation?.kind === "file") {
    await checkOutput(outputLocation.path);
  }
  const targetUrl =
    outputLocation?.kind === "url" ? outputLocation.url : undefined;
  if (targetUrl) {
    // Validate URL syntax upfront without network calls before reading local input.
    parseFeishuUrl(targetUrl);
  }

  // Read and convert local input before contacting Feishu so local errors fail fast.
  const scene = await readJsonFile(inputLocation.path);
  const importing = targetUrl !== undefined;
  const assets = new Map<string, RasterAsset>();
  const { payload, warnings } = await convert(
    scene,
    importing ? { assets } : {},
  );

  if (!importing) {
    const data = JSON.stringify(payload, null, 2) + "\n";
    emitWarnings(warnings, stderr);
    await writeOutput(outputLocation, data, stdout);
    return 0;
  }

  const target = await resolveTarget(
    targetUrl,
    createLarkTargetReader(runLark),
  );

  const notes = payload.nodes.flatMap((node) =>
    node.sticky_note ? [node.sticky_note] : [],
  );
  if (notes.length > 0) {
    const author = await stickyNoteAuthor(runLark);
    for (const note of notes) note.user_id = author;
  }

  let data = JSON.stringify(payload, null, 2) + "\n";
  const idempotencyKey = buildIdempotencyKey(data, assets);

  let token: string;
  if (target.boardToken !== undefined) {
    token = target.boardToken;
  } else {
    const board = await createWhiteboard(
      runLark,
      target.documentId,
      idempotencyKey,
    );
    token = board.token;
    stderr(`Whiteboard: ${formatWhiteboardUrl(targetUrl, board.blockId)}\n`);
  }

  if (assets.size > 0) {
    await uploadAssets(payload.nodes, assets, token, runLark, cwd);
    data = JSON.stringify(payload, null, 2) + "\n";
  }
  emitWarnings(warnings, stderr);

  const result = await appendWhiteboardNodes(runLark, {
    token,
    idempotencyKey,
    nodesJson: data,
  });
  if (result.stdout) stderr(ensureTrailingNewline(result.stdout));
  if (result.stderr) stderr(ensureTrailingNewline(result.stderr));
  return result.status;
}
