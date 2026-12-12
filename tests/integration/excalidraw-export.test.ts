import { Buffer } from "node:buffer";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { ValidateFunction } from "ajv/dist/2020.js";
import { beforeAll, describe, expect, test, vi } from "vitest";

import { runCli } from "../../src/cli/command.js";
import { convert, type ExcalidrawScene } from "../../src/converter/index.js";
import type { RunLark } from "../../src/lark/client.js";
import {
  createSchemaValidator,
  listFiles,
} from "../helpers/schemas/validator.js";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const fixturesDir = join(repoRoot, "tests/fixtures/whiteboard-payload");
const larkSchemaDir = join(repoRoot, "schemas/lark");
const excalidrawSchemaDir = join(repoRoot, "schemas/excalidraw");
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==",
  "base64",
);

const offlineFixtures = [
  "basic",
  "frame",
  "mixed-drawing",
  "unsupported-embeds",
  "elements/rectangle",
  "elements/rectangle_with_text",
  "elements/ellipse",
  "elements/ellipse_with_text",
  "elements/diamond",
  "elements/diamond_with_text",
  "elements/text",
  "elements/arrow",
  "elements/frame",
  "elements/line",
  "elements/freedraw",
  "elements/stickynote",
];

const onlineImageFixtures = [
  "all-features",
  "elements/image",
];

function option(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

describe("to-excalidraw integration exports", () => {
  let validateExcalidraw: ValidateFunction;
  let validateLark: ValidateFunction;

  beforeAll(async () => {
    const [
      excalidraw,
      lark,
    ] = await Promise.all([
      createSchemaValidator(excalidrawSchemaDir, "scene.schema.json"),
      createSchemaValidator(larkSchemaDir, "whiteboard-nodes.schema.json"),
    ]);
    validateExcalidraw = excalidraw.validate;
    validateLark = lark.validate;
  });

  test("covers every .nodes.json fixture across offline and online export tests", async () => {
    const discovered = (await listFiles(fixturesDir, ".nodes.json"))
      .map((file) =>
        relative(fixturesDir, file)
          .replace(/\\/g, "/")
          .replace(/\.nodes\.json$/, ""),
      )
      .sort();
    expect(
      [
        ...offlineFixtures,
        ...onlineImageFixtures,
      ].sort(),
    ).toEqual(discovered);
  });

  test.each(offlineFixtures)(
    "exports %s nodes fixture to a schema-valid round-trippable Excalidraw v2 scene",
    async (name) => {
      const source = join(fixturesDir, `${name}.nodes.json`);
      const cwd = await mkdtemp(join(tmpdir(), "lark-excalidraw-export-"));
      const stdoutChunks: string[] = [];
      const stderrChunks: string[] = [];
      const runLark = vi.fn<RunLark>();

      try {
        const exitCode = await runCli(
          [
            "to-excalidraw",
            "-i",
            source,
          ],
          {
            cwd,
            runLark,
            stdout: (chunk) => {
              stdoutChunks.push(chunk);
            },
            stderr: (chunk) => {
              stderrChunks.push(chunk);
            },
          },
        );

        expect(stderrChunks).toEqual([]);
        expect(exitCode).toBe(0);
        expect(runLark).not.toHaveBeenCalled();

        const scene = JSON.parse(stdoutChunks.join("")) as ExcalidrawScene;
        expect(scene.type).toBe("excalidraw");
        expect(scene.version).toBe(2);
        expect(scene.elements.length).toBeGreaterThan(0);
        expect(validateExcalidraw(scene)).toBe(true);
        expect(validateExcalidraw.errors ?? null).toBeNull();

        // Every exported scene must convert cleanly back to schema-valid Feishu nodes.
        const roundTripped = await convert(scene);
        expect(roundTripped.payload.nodes.length).toBeGreaterThan(0);
        expect(validateLark(roundTripped.payload)).toBe(true);
        expect(validateLark.errors ?? null).toBeNull();
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );

  test("exports all-features fixture online with image download via blockToken URL and round-trips cleanly", async () => {
    const nodesPayload = JSON.parse(
      await readFile(join(fixturesDir, "all-features.nodes.json"), "utf8"),
    ) as { nodes: unknown[] };
    const cwd = await mkdtemp(join(tmpdir(), "lark-excalidraw-export-online-"));
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    const calls: string[][] = [];

    const runLark: RunLark = async (args) => {
      calls.push([...args]);
      const [
        service,
        action,
      ] = args;
      if (service === "api" && action === "GET") {
        return {
          status: 0,
          stdout: JSON.stringify({ ok: true, data: { theme: "default" } }),
          stderr: "",
        };
      }
      if (service === "whiteboard" && action === "+query") {
        return {
          status: 0,
          stdout: JSON.stringify({ ok: true, data: nodesPayload }),
          stderr: "",
        };
      }
      if (service === "docs" && action === "+media-download") {
        const output = option(args, "--output");
        if (!output) {
          throw new Error("Expected --output path for image download");
        }
        await writeFile(resolve(cwd, output), PNG_BYTES);
        return {
          status: 0,
          stdout: JSON.stringify({
            ok: true,
            data: {
              content_type: "application/octet-stream",
              saved_path: output,
              size_bytes: PNG_BYTES.length,
            },
          }),
          stderr: "",
        };
      }
      throw new Error(`Unexpected Lark CLI command: ${args.join(" ")}`);
    };

    try {
      const exitCode = await runCli(
        [
          "to-excalidraw",
          "-i",
          "https://my.feishu.cn/wiki/WikiFixture?openbrd=1&blockId=Block1&blockType=whiteboard&blockToken=BoardFixture#Block1",
        ],
        {
          cwd,
          runLark,
          stdout: (chunk) => {
            stdoutChunks.push(chunk);
          },
          stderr: (chunk) => {
            stderrChunks.push(chunk);
          },
        },
      );

      expect(stderrChunks).toEqual([]);
      expect(exitCode).toBe(0);

      // Verify exact Lark CLI calls and arguments.
      expect(calls).toHaveLength(3);
      expect(calls[0]).toEqual([
        "api",
        "GET",
        "/open-apis/board/v1/whiteboards/BoardFixture/theme",
        "--as",
        "user",
      ]);
      expect(option(calls[1]!, "--whiteboard-token")).toBe("BoardFixture");
      expect(option(calls[2]!, "--token")).toBe("fixture-native-image");
      expect(option(calls[2]!, "--type")).toBe("media");

      const scene = JSON.parse(stdoutChunks.join("")) as ExcalidrawScene;
      expect(validateExcalidraw(scene)).toBe(true);
      expect(validateExcalidraw.errors ?? null).toBeNull();

      const types = new Set(scene.elements.map((element) => element.type));
      expect(types).toEqual(
        new Set([
          "frame",
          "rectangle",
          "ellipse",
          "diamond",
          "text",
          "arrow",
          "line",
          "freedraw",
          "stickynote",
          "image",
        ]),
      );
      expect(Object.keys(scene.files)).toHaveLength(1);

      // Round-trip the online scene back to Feishu nodes and validate against schemas/lark.
      const assets = new Map();
      const roundTripped = await convert(scene, { assets });
      expect(assets.size).toBe(1);
      for (const node of roundTripped.payload.nodes) {
        if (node.type === "image" && node.image && assets.has(node.id)) {
          node.image.token = "uploaded-fixture-image";
        }
      }
      expect(validateLark(roundTripped.payload)).toBe(true);
      expect(validateLark.errors ?? null).toBeNull();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
