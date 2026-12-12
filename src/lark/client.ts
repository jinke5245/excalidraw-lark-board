import { spawn } from "node:child_process";
import { constants } from "node:os";

/** Captured output and exit status from a single Lark CLI invocation. */
export interface LarkResult {
  status: number;
  stdout: string;
  stderr: string;
}

/** Runs the Lark CLI with an argument vector and optional UTF-8 stdin. */
export type RunLark = (args: string[], input?: string) => Promise<LarkResult>;

/**
 * Creates a `RunLark` adapter invoking the given executable without a shell.
 * Accepts an explicit executable and optional working directory for testability.
 */
export function createLarkRunner(
  executable = "lark-cli",
  cwd?: string,
): RunLark {
  return (args, input) =>
    new Promise((resolve, reject) => {
      const child = spawn(executable, args, cwd ? { cwd } : undefined);
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.on("error", reject);
      child.on("close", (status, signal) => {
        const signalCode =
          signal !== null ? constants.signals[signal] : undefined;
        resolve({
          status: status ?? (signalCode !== undefined ? 128 + signalCode : 1),
          stdout,
          stderr,
        });
      });
      child.stdin.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code !== "EPIPE") reject(error);
      });
      child.stdin.end(input);
    });
}

/** Invokes the installed Lark CLI without passing arguments through a shell. */
export const runLark: RunLark = createLarkRunner();

/** Narrows a JSON value to a non-array object for response validation. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Parses JSON returned by `lark-cli`, wrapping syntax errors with context. */
export function parseLarkJson(raw: string, context = "lark-cli"): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    const preview = raw.trim().slice(0, 200);
    throw new Error(
      `${context} returned invalid JSON${preview ? `: ${preview}` : ""}`,
      { cause: error },
    );
  }
}

/** Returns a successful Lark JSON envelope, or surfaces the CLI error details. */
export async function requestLark(run: RunLark, args: string[]) {
  const result = await run(args);
  if (result.status !== 0) {
    throw new Error(
      [
        result.stdout.trim(),
        result.stderr.trim(),
      ]
        .filter(Boolean)
        .join("\n") || `lark-cli failed with exit code ${result.status}`,
    );
  }
  const response = parseLarkJson(result.stdout);
  if (!isRecord(response) || response.ok !== true || !isRecord(response.data)) {
    throw new Error(`lark-cli request failed: ${result.stdout.trim()}`);
  }
  return { ok: true as const, data: response.data };
}
