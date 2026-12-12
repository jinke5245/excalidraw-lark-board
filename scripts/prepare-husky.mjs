import { spawnSync as defaultSpawnSync } from "node:child_process";
import { constants } from "node:fs";
import { access as defaultAccess } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const skipCommands = new Set([
  "pack",
  "publish",
]);

function defaultHasHusky() {
  try {
    createRequire(import.meta.url).resolve("husky/package.json");
    return true;
  } catch {
    return false;
  }
}

/**
 * Installs Husky Git hooks during local development installs.
 * Skips cleanly in CI, pack/publish lifecycles, production installs without
 * Husky, or non-writable / non-Git directories.
 */
export async function prepareHusky({
  env = process.env,
  access = defaultAccess,
  spawnSync = defaultSpawnSync,
  hasHusky = defaultHasHusky,
} = {}) {
  if (
    env.CI === "true" ||
    env.CI === "1" ||
    env.HUSKY === "0" ||
    skipCommands.has(env.npm_command ?? "") ||
    !hasHusky()
  ) {
    return 0;
  }

  try {
    const gitDir = spawnSync(
      "git",
      [
        "rev-parse",
        "--git-dir",
      ],
      { encoding: "utf8" },
    );
    if (gitDir.status !== 0 || !gitDir.stdout) {
      return 0;
    }
    await access(gitDir.stdout.trim(), constants.W_OK);
  } catch {
    return 0;
  }

  const result = spawnSync("husky", {
    stdio: "inherit",
    shell: true,
  });
  return result.status ?? 1;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(await prepareHusky());
}
