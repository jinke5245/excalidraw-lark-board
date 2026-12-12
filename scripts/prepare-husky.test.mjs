import { constants } from "node:fs";

import { expect, test, vi } from "vitest";

import { prepareHusky } from "./prepare-husky.mjs";

function createDeps(overrides = {}) {
  const access = vi.fn().mockResolvedValue(undefined);
  const spawnSync = vi
    .fn()
    .mockReturnValueOnce({ status: 0, stdout: ".git\n" })
    .mockReturnValueOnce({ status: 0 });
  const hasHusky = vi.fn().mockReturnValue(true);
  return {
    env: {},
    access,
    spawnSync,
    hasHusky,
    ...overrides,
  };
}

test.each([
  [
    "CI",
    "true",
  ],
  [
    "CI",
    "1",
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
  const deps = createDeps({ env: { [name]: value } });

  const code = await prepareHusky(deps);

  expect(code).toBe(0);
  expect(deps.spawnSync).not.toHaveBeenCalled();
  expect(deps.access).not.toHaveBeenCalled();
});

test("skips installation when Husky is not installed (e.g. production install)", async () => {
  const deps = createDeps({ hasHusky: vi.fn().mockReturnValue(false) });

  const code = await prepareHusky(deps);

  expect(code).toBe(0);
  expect(deps.spawnSync).not.toHaveBeenCalled();
  expect(deps.access).not.toHaveBeenCalled();
});

test("installs Husky when the Git directory is writable", async () => {
  const deps = createDeps({ env: { CI: "false", npm_command: "install" } });

  const code = await prepareHusky(deps);

  expect(code).toBe(0);
  expect(deps.spawnSync).toHaveBeenNthCalledWith(
    1,
    "git",
    [
      "rev-parse",
      "--git-dir",
    ],
    { encoding: "utf8" },
  );
  expect(deps.access).toHaveBeenCalledWith(".git", constants.W_OK);
  expect(deps.spawnSync).toHaveBeenNthCalledWith(2, "husky", {
    stdio: "inherit",
    shell: true,
  });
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
  const deps = createDeps({
    spawnSync: vi.fn().mockReturnValueOnce(result),
  });

  const code = await prepareHusky(deps);

  expect(code).toBe(0);
  expect(deps.access).not.toHaveBeenCalled();
  expect(deps.spawnSync).toHaveBeenCalledTimes(1);
});

test("skips installation when the Git directory is not writable", async () => {
  const deps = createDeps({
    access: vi.fn().mockRejectedValueOnce(new Error("EACCES")),
  });

  const code = await prepareHusky(deps);

  expect(code).toBe(0);
  expect(deps.spawnSync).toHaveBeenCalledTimes(1);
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
])("propagates Husky status %s as exit code %s", async (status, expected) => {
  const deps = createDeps({
    spawnSync: vi
      .fn()
      .mockReturnValueOnce({ status: 0, stdout: ".git\n" })
      .mockReturnValueOnce({ status }),
  });

  const code = await prepareHusky(deps);

  expect(deps.spawnSync).toHaveBeenCalledTimes(2);
  expect(code).toBe(expected);
});
