import { Buffer } from "node:buffer";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test, vi } from "vitest";

import { runCli } from "../../src/cli/command.js";
import type { ElementType } from "../../src/converter/index.js";
import type { RunLark } from "../../src/lark/client.js";
import { listFiles } from "../helpers/schemas/validator.js";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const fixturesDir = join(repoRoot, "tests/fixtures/whiteboard-payload");
const board = "wbcnFixtureBoard";
const author = "ou_FixtureAuthor";
const pressureWarning = (id: string) =>
  `Warning: ${id}: pressure converted to a uniform stroke width\n`;

type FixtureOptions = {
  nativeImage?: true;
  warnings?: string[];
};

const elementCases = {
  rectangle: {},
  ellipse: {},
  diamond: {},
  text: {},
  arrow: {},
  frame: {},
  line: {},
  freedraw: { warnings: [pressureWarning("poc-freedraw")] },
  stickynote: {},
  image: { nativeImage: true },
} satisfies Record<ElementType, FixtureOptions>;

const cases: (FixtureOptions & { name: string; elementType?: string })[] = [
  { name: "basic" },
  { name: "frame" },
  { name: "mixed-drawing", warnings: [pressureWarning("mixed-stroke")] },
  {
    name: "all-features",
    nativeImage: true,
    warnings: [pressureWarning("poc-freedraw")],
  },
  {
    name: "unsupported-embeds",
    warnings: [
      "Warning: unsupported-embeddable: skipped unsupported element type 'embeddable'\n",
      "Warning: unsupported-iframe: skipped unsupported element type 'iframe'\n",
      "Warning: unsupported-magicframe: skipped unsupported element type 'magicframe'\n",
    ],
  },
  ...Object.entries(elementCases).map(
    ([
      elementType,
      options,
    ]) => ({
      name: `elements/${elementType}`,
      elementType,
      ...options,
    }),
  ),
  ...(
    [
      "rectangle",
      "ellipse",
      "diamond",
    ] as const
  ).map((elementType) => ({
    name: `elements/${elementType}_with_text`,
    elementType,
  })),
];

function option(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

function success(data: unknown) {
  return { status: 0, stdout: JSON.stringify({ ok: true, data }), stderr: "" };
}

describe("to-lark whiteboard payload golden fixtures", () => {
  test("covers every .excalidraw fixture in tests/fixtures/whiteboard-payload", async () => {
    const discovered = (await listFiles(fixturesDir, ".excalidraw"))
      .map((file) =>
        relative(fixturesDir, file)
          .replace(/\\/g, "/")
          .replace(/\.excalidraw$/, ""),
      )
      .sort();
    const configured = cases.map((entry) => entry.name).sort();
    expect(configured).toEqual(discovered);
  });

  test.each(cases)(
    "matches the final whiteboard payload for $name",
    async ({ name, elementType, nativeImage, warnings = [] }) => {
      const source = join(fixturesDir, `${name}.excalidraw`);
      const scene = JSON.parse(await readFile(source, "utf8")) as {
        elements: { type: string }[];
        files: Record<string, { dataURL: string }>;
      };
      expect(scene.elements.map((element) => element.type)).toEqual(
        expect.arrayContaining(elementType ? [elementType] : []),
      );
      const expected: unknown = JSON.parse(
        await readFile(join(fixturesDir, `${name}.nodes.json`), "utf8"),
      );
      const embedded = nativeImage ? Object.values(scene.files) : [];
      expect(embedded).toHaveLength(nativeImage ? 1 : 0);
      let imageToUpload: Buffer | undefined;
      if (nativeImage) {
        const encoded = embedded[0]?.dataURL.split(",")[1];
        if (!encoded) {
          throw new Error(
            "Expected base64 data for the fixture's native image",
          );
        }
        imageToUpload = Buffer.from(encoded, "base64");
      }

      const cwd = await mkdtemp(join(tmpdir(), "lark-excalidraw-payload-"));
      const uploads: Buffer[] = [];
      const uploadArgs: string[][] = [];
      const requests: { args: string[]; input: string }[] = [];
      const diagnostics: string[] = [];
      const stdout = vi.fn();

      const runLark: RunLark = async (args, input) => {
        const [
          service,
          action,
        ] = args;
        if (service === "api" && action === "GET") {
          return success({ theme: "default" });
        }
        if (service === "auth" && action === "status") {
          return {
            status: 0,
            stdout: JSON.stringify({
              identities: { user: { openId: author } },
            }),
            stderr: "",
          };
        }
        if (service === "docs" && action === "+media-upload") {
          if (!imageToUpload) {
            throw new Error("Unexpected image upload");
          }
          const filename = option(args, "--file");
          if (!filename) {
            throw new Error("Expected a file to upload");
          }
          uploadArgs.push([...args]);
          uploads.push(await readFile(resolve(cwd, filename)));
          return success({ file_token: "fixture-native-image" });
        }
        if (service === "whiteboard" && action === "+update" && input) {
          requests.push({ args, input });
          return success({});
        }
        throw new Error(`Unexpected Lark CLI command: ${args.join(" ")}`);
      };

      try {
        const exitCode = await runCli(
          [
            "to-lark",
            "-i",
            source,
            "-o",
            `https://my.feishu.cn/board/${board}`,
          ],
          {
            cwd,
            runLark,
            stdout,
            stderr: (message) => {
              diagnostics.push(message);
            },
          },
        );

        expect(exitCode).toBe(0);
        expect(stdout).not.toHaveBeenCalled();
        expect(
          diagnostics.filter((message) => message.startsWith("Warning:")),
        ).toEqual(warnings);
        expect(uploads).toEqual(imageToUpload ? [imageToUpload] : []);
        for (const args of uploadArgs) {
          expect(option(args, "--parent-type")).toBe("whiteboard");
          expect(option(args, "--parent-node")).toBe(board);
        }
        expect(
          requests.map(({ args }) => [
            option(args, "--source"),
            option(args, "--input_format"),
            option(args, "--whiteboard-token"),
          ]),
        ).toEqual([
          [
            "-",
            "raw",
            board,
          ],
        ]);
        expect(requests.map(({ input }) => JSON.parse(input))).toEqual([
          expected,
        ]);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );
});
