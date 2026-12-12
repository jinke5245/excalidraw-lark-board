import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { convertFromLark, type ImageLoader } from "../converter/index.js";
import {
  createLarkTargetReader,
  downloadWhiteboardImage,
  queryWhiteboardNodes,
} from "../lark/whiteboard.js";
import { parseLocation, resolveTarget } from "../target/index.js";
import {
  assertPathInsideDir,
  checkOutput,
  createWorkspaceTempDir,
  emitWarnings,
  readJsonFile,
  writeOutput,
  type CliDependencies,
} from "./io.js";

/** Options for the `to-excalidraw` subcommand. */
export interface ToExcalidrawOptions {
  input: string;
  output?: string;
}

/** Converts a Feishu whiteboard or local raw node JSON file into an Excalidraw v2 scene. */
export async function runToExcalidraw(
  options: ToExcalidrawOptions,
  dependencies: CliDependencies,
): Promise<number> {
  const { runLark, stdout, stderr, cwd = process.cwd() } = dependencies;
  const outputLocation =
    options.output === undefined ? undefined : parseLocation(options.output);
  if (outputLocation?.kind === "url") {
    throw new Error("remote output URLs are not supported by to-excalidraw");
  }
  if (outputLocation?.kind === "file") {
    await checkOutput(outputLocation.path);
  }

  const inputLocation = parseLocation(options.input);
  let rawNodes: unknown;
  let loadImage: ImageLoader | undefined;
  const temp = createWorkspaceTempDir(cwd);

  try {
    if (inputLocation.kind === "file") {
      rawNodes = await readJsonFile(inputLocation.path);
    } else {
      const target = await resolveTarget(
        inputLocation.url,
        createLarkTargetReader(runLark),
      );
      if (!("boardToken" in target) || !target.boardToken) {
        throw new Error(
          "URL resolved to a document rather than a whiteboard; expected a Feishu whiteboard URL with a board route, whiteboard #blockId, or blockToken",
        );
      }
      rawNodes = await queryWhiteboardNodes(runLark, target.boardToken);
      let downloadCount = 0;
      loadImage = async (fileToken, nodeId) => {
        const downloadDir = await temp.getDir();
        downloadCount += 1;
        const safeNodeId = nodeId.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 64);
        const targetPath = join(
          downloadDir,
          `${downloadCount}-${safeNodeId || "image"}`,
        );
        try {
          const downloaded = await downloadWhiteboardImage(
            runLark,
            fileToken,
            temp.relativePath(targetPath),
          );
          const safeSavedPath = assertPathInsideDir(
            downloadDir,
            downloaded.savedPath,
            cwd,
          );
          const data = await readFile(safeSavedPath);
          return {
            data,
            ...(downloaded.contentType
              ? { contentType: downloaded.contentType }
              : {}),
          };
        } catch (error) {
          throw new Error(
            `image download failed for ${nodeId}: ${error instanceof Error ? error.message : error}`,
            {
              cause: error,
            },
          );
        }
      };
    }

    const { scene, warnings } = await convertFromLark(
      rawNodes,
      loadImage ? { loadImage } : {},
    );
    const data = JSON.stringify(scene, null, 2) + "\n";
    emitWarnings(warnings, stderr);
    await writeOutput(outputLocation, data, stdout);
    return 0;
  } finally {
    await temp.cleanup();
  }
}
