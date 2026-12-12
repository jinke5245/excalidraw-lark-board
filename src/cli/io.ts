import {
  access,
  constants,
  lstat,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isRecord, type RunLark } from "../lark/client.js";
import type { Location } from "../target/index.js";

/** External services, working directory, and output streams used by CLI commands. */
export interface CliDependencies {
  runLark: RunLark;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd?: string;
}

/** Verifies that an output file does not exist (including broken symlinks) and its parent directory is writable. */
export async function checkOutput(filename: string): Promise<void> {
  try {
    await lstat(filename);
    throw new Error(`output already exists: ${filename}`);
  } catch (error) {
    if (!isRecord(error) || error.code !== "ENOENT") throw error;
  }
  const parent = dirname(filename);
  await access(parent, constants.W_OK);
}

/** Reads a UTF-8 JSON file, stripping any leading BOM. */
export async function readJsonFile(filename: string): Promise<unknown> {
  const raw = (await readFile(filename, "utf8")).replace(/^\uFEFF/, "");
  return JSON.parse(raw);
}

/** Emits conversion warnings line-by-line to stderr. */
export function emitWarnings(
  warnings: readonly string[],
  stderr: (text: string) => void,
): void {
  for (const warning of warnings) {
    stderr(`Warning: ${warning}\n`);
  }
}

/** Writes text to an exclusive local file path or to stdout when no file output is given. */
export async function writeOutput(
  outputLocation: Location | undefined,
  content: string,
  stdout: (text: string) => void,
): Promise<void> {
  if (outputLocation?.kind === "file") {
    await writeFile(outputLocation.path, content, {
      encoding: "utf8",
      flag: "wx",
    });
  } else {
    stdout(content);
  }
}

/** Verifies that `candidatePath` resolves inside `containerDir`, preventing path escape. */
export function assertPathInsideDir(
  containerDir: string,
  candidatePath: string,
  cwd: string,
): string {
  const resolvedDir = resolve(cwd, containerDir);
  const resolvedTarget = resolve(cwd, candidatePath);
  const rel = relative(resolvedDir, resolvedTarget);
  if (rel.startsWith("..") || isAbsolute(rel) || rel === "") {
    throw new Error(
      `downloaded file path escaped temporary directory: ${candidatePath}`,
    );
  }
  return resolvedTarget;
}

/**
 * Lazily creates a single `.feishu-assets-*` directory under `cwd` (safe under
 * concurrent callers) and removes it cleanly in `cleanup()`.
 */
export function createWorkspaceTempDir(cwd: string) {
  let dirPromise: Promise<string> | undefined;
  return {
    getDir(): Promise<string> {
      dirPromise ??= mkdtemp(join(cwd, ".feishu-assets-"));
      return dirPromise;
    },
    relativePath(targetPath: string): string {
      return relative(cwd, targetPath);
    },
    async cleanup(): Promise<void> {
      if (!dirPromise) return;
      const dir = await dirPromise.catch(() => undefined);
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

/** Appends a trailing newline if non-empty output lacks one. */
export function ensureTrailingNewline(text: string): string {
  if (!text) return text;
  return text.endsWith("\n") ? text : `${text}\n`;
}
