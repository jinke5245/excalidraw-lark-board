import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { spawnSync } from "node:child_process";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("node:fs/promises", () => ({ access: vi.fn() }));
vi.mock("node:child_process", () => ({ spawnSync: vi.fn() }));

const exit = new Error("process.exit");
let exitSpy;

async function runScript() {
  await expect(import("./prepare-husky.mjs")).rejects.toBe(exit);
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("CI", "");
  vi.stubEnv("HUSKY", "");
  vi.stubEnv("npm_command", "");
  access.mockResolvedValue(undefined);
  spawnSync.mockReturnValueOnce({ status: 0, stdout: ".git\n" });
  spawnSync.mockReturnValueOnce({ status: 0 });
  exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
    throw exit;
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test.each([
  [
    "CI",
    "true",
  ],
  [
    "HUSKY",
    "0",
  ],
  [
    "npm_command",
    "pack",
  ],
  [
    "npm_command",
    "publish",
  ],
])("skips installation when %s is %s", async (name, value) => {
  vi.stubEnv(name, value);

  await runScript();

  expect(exitSpy).toHaveBeenLastCalledWith(0);
  expect(spawnSync).not.toHaveBeenCalled();
  expect(access).not.toHaveBeenCalled();
});

test("installs Husky when the Git directory is writable", async () => {
  vi.stubEnv("CI", "false");
  vi.stubEnv("npm_command", "install");

  await runScript();

  expect(spawnSync).toHaveBeenNthCalledWith(
    1,
    "git",
    [
      "rev-parse",
      "--git-dir",
    ],
    { encoding: "utf8" },
  );
  expect(access).toHaveBeenCalledWith(".git", constants.W_OK);
  expect(spawnSync).toHaveBeenNthCalledWith(2, "husky", {
    stdio: "inherit",
    shell: true,
  });
  expect(exitSpy).toHaveBeenLastCalledWith(0);
});

test.each([
  [
    "Git returns an error",
    { status: 128, stdout: "" },
  ],
  [
    "Git cannot be started",
    { status: null, stdout: null },
  ],
])("skips installation when %s", async (_description, result) => {
  spawnSync.mockReset().mockReturnValueOnce(result);

  await runScript();

  expect(exitSpy).toHaveBeenLastCalledWith(0);
  expect(access).not.toHaveBeenCalled();
  expect(spawnSync).toHaveBeenCalledTimes(1);
});

test("skips installation when the Git directory is not writable", async () => {
  access.mockRejectedValueOnce(new Error("EACCES"));

  await runScript();

  expect(exitSpy).toHaveBeenLastCalledWith(0);
  expect(spawnSync).toHaveBeenCalledTimes(1);
});

test.each([
  [
    42,
    42,
  ],
  [
    null,
    1,
  ],
])("propagates Husky status %s as exit code %s", async (status, code) => {
  spawnSync.mockReset();
  spawnSync.mockReturnValueOnce({ status: 0, stdout: ".git\n" });
  spawnSync.mockReturnValueOnce({ status });

  await runScript();

  expect(spawnSync).toHaveBeenCalledTimes(2);
  expect(exitSpy).toHaveBeenLastCalledWith(code);
});
