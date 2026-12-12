import { constants } from "node:os";
import { describe, expect, it, vi } from "vitest";

import {
  createLarkRunner,
  parseLarkJson,
  requestLark,
  type RunLark,
} from "./client.js";

describe("createLarkRunner", () => {
  it("captures UTF-8 stdout, stderr, stdin, and exit code from a real subprocess", async () => {
    const runner = createLarkRunner(process.execPath);
    const result = await runner(
      [
        "-e",
        'let d="";process.stdin.setEncoding("utf8");process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>{process.stdout.write("OUT:"+d);process.stderr.write("ERR");process.exit(3);});',
      ],
      "中文输入",
    );
    expect(result).toEqual({
      status: 3,
      stdout: "OUT:中文输入",
      stderr: "ERR",
    });
  });

  it("maps signal termination to 128 + signal number without producing NaN", async () => {
    const runner = createLarkRunner(process.execPath);
    const result = await runner([
      "-e",
      "process.kill(process.pid, 'SIGTERM')",
    ]);
    expect(result.status).toBe(128 + constants.signals.SIGTERM);
    expect(Number.isFinite(result.status)).toBe(true);
  });

  it("rejects with ENOENT when the executable does not exist", async () => {
    const runner = createLarkRunner("nonexistent-lark-cli-binary-for-test");
    await expect(runner(["--version"])).rejects.toThrow(/ENOENT/);
  });

  it("ignores EPIPE when the child exits before reading stdin", async () => {
    const runner = createLarkRunner(process.execPath);
    const result = await runner(
      [
        "-e",
        "process.exit(0)",
      ],
      "x".repeat(1024 * 64),
    );
    expect(result.status).toBe(0);
  });
});

describe("parseLarkJson", () => {
  it("parses valid JSON and wraps invalid JSON with contextual error", () => {
    expect(parseLarkJson('{"ok":true}')).toEqual({ ok: true });
    expect(() => parseLarkJson("not json", "lark-cli auth")).toThrow(
      /lark-cli auth returned invalid JSON: not json/,
    );
    expect(() => parseLarkJson("   ")).toThrow(
      /lark-cli returned invalid JSON/,
    );
  });
});

describe("requestLark", () => {
  it("returns ok envelope data on success", async () => {
    const run = vi.fn<RunLark>().mockResolvedValue({
      status: 0,
      stdout: JSON.stringify({ ok: true, data: { theme: "default" } }),
      stderr: "",
    });
    await expect(requestLark(run, ["api"])).resolves.toEqual({
      ok: true,
      data: { theme: "default" },
    });
  });

  it("surfaces combined stdout and stderr or fallback exit code on non-zero status", async () => {
    const withOutput = vi.fn<RunLark>().mockResolvedValue({
      status: 2,
      stdout: "out detail\n",
      stderr: "err detail\n",
    });
    await expect(requestLark(withOutput, ["api"])).rejects.toThrow(
      "out detail\nerr detail",
    );

    const silent = vi.fn<RunLark>().mockResolvedValue({
      status: 9,
      stdout: "  ",
      stderr: "",
    });
    await expect(requestLark(silent, ["api"])).rejects.toThrow(
      "lark-cli failed with exit code 9",
    );
  });

  it("rejects malformed JSON, ok:false envelopes, and non-object data", async () => {
    for (const stdout of [
      "plain text",
      JSON.stringify({ ok: false, data: {} }),
      JSON.stringify({ ok: true, data: [] }),
      JSON.stringify({ ok: true }),
    ]) {
      const run = vi.fn<RunLark>().mockResolvedValue({
        status: 0,
        stdout,
        stderr: "",
      });
      await expect(requestLark(run, ["api"])).rejects.toThrow();
    }
  });
});
