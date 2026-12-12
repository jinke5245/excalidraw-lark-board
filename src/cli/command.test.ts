import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type RunLark } from "../lark/client.js";
import { runCli, type CliDependencies } from "./command.js";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==";
const pixels = Buffer.from(PNG, "base64");
const docTarget = "https://my.feishu.cn/docx/docxTest";
const boardUrl = "https://my.feishu.cn/board/wbcnTest";
const wikiBoardUrl =
  "https://my.feishu.cn/wiki/WikiTest?openbrd=1&doc_app_id=501&blockId=doxcnTest&blockType=whiteboard&blockToken=wbcnTest#doxcnTest";

const success = (data: unknown) => ({
  status: 0,
  stdout: JSON.stringify({ ok: true, data }),
  stderr: "",
});
const empty = { status: 0, stdout: "", stderr: "" };
const runLark = vi.fn<RunLark>();
const stdout = vi.fn<(text: string) => void>();
const stderr = vi.fn<(text: string) => void>();
let dependencies: CliDependencies;
let directory: string;
let input: string;

const element = (id: string, type: string, fields = {}) => ({
  id,
  type,
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  ...fields,
});

async function writeScene(elements: unknown[], files = {}) {
  await writeFile(
    input,
    JSON.stringify({ type: "excalidraw", version: 2, elements, files }),
  );
}

function option(args: string[], name: string): string {
  const index = args.indexOf(name);
  const value = index === -1 ? undefined : args[index + 1];
  if (value === undefined) throw new Error("missing value for " + name);
  return value;
}

beforeEach(async () => {
  vi.resetAllMocks();
  directory = await mkdtemp(join(tmpdir(), "excalidraw-cli-test-"));
  input = join(directory, "scene.excalidraw");
  dependencies = { runLark, stdout, stderr, cwd: directory };
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

test("shows root and subcommand help", async () => {
  expect(await runCli(["--help"], dependencies)).toBe(0);
  const rootHelp = stdout.mock.calls.flat().join("");
  expect(rootHelp).toContain("to-lark");
  expect(rootHelp).toContain("to-excalidraw");

  stdout.mockClear();
  expect(
    await runCli(
      [
        "to-lark",
        "--help",
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(stdout.mock.calls.flat().join("")).toContain("-i, --input <source>");

  stdout.mockClear();
  expect(
    await runCli(
      [
        "to-excalidraw",
        "--help",
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(stdout.mock.calls.flat().join("")).toContain("-i, --input <source>");
  expect(runLark).not.toHaveBeenCalled();
});

test.each([
  "--version",
  "-V",
])("shows the package version with %s", async (flag) => {
  const packageJson = JSON.parse(
    await readFile(new URL("../../package.json", import.meta.url), "utf8"),
  ) as { version: string };

  expect(await runCli([flag], dependencies)).toBe(0);
  expect(stdout).toHaveBeenCalledExactlyOnceWith(`${packageJson.version}\n`);
  expect(stderr).not.toHaveBeenCalled();
  expect(runLark).not.toHaveBeenCalled();
});

test.each([
  [
    "missing subcommand",
    [
      "-i",
      "scene.excalidraw",
    ],
  ],
  [
    "removed legacy positional form",
    ["scene.excalidraw"],
  ],
  [
    "removed --whiteboard-token option",
    [
      "to-lark",
      "-i",
      "scene.excalidraw",
      "--whiteboard-token",
      "wbcnTest",
    ],
  ],
  [
    "removed --snapshot option",
    [
      "to-lark",
      "-i",
      "scene.excalidraw",
      "--snapshot",
      "web=page.png",
    ],
  ],
  [
    "missing -i on to-lark",
    ["to-lark"],
  ],
  [
    "missing -i on to-excalidraw",
    ["to-excalidraw"],
  ],
])("rejects invalid CLI invocations: %s", async (_label, args) => {
  expect(await runCli(args, dependencies)).toBe(2);
  expect(stdout).not.toHaveBeenCalled();
  expect(runLark).not.toHaveBeenCalled();
});

test("to-lark prints node JSON to stdout when -o is omitted", async () => {
  await writeScene([element("a", "rectangle")]);
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(JSON.parse(stdout.mock.calls.flat().join(""))).toMatchObject({
    nodes: [{ type: "composite_shape" }],
  });
  expect(stderr).not.toHaveBeenCalled();
  expect(runLark).not.toHaveBeenCalled();
});

test("to-lark rejects remote URL inputs and plain HTTP outputs", async () => {
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        boardUrl,
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(stderr.mock.calls.flat().join("")).toContain(
    "remote input URLs are not supported by to-lark",
  );

  stderr.mockClear();
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        "http://my.feishu.cn/docx/docxTest",
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(stderr.mock.calls.flat().join("")).toContain("HTTPS");
  expect(runLark).not.toHaveBeenCalled();
});

test("to-lark uses the signed-in author for native sticky notes", async () => {
  await writeScene([element("note", "stickynote")]);
  const payloads: unknown[] = [];
  runLark.mockImplementation(async (args, data) => {
    if (args[0] === "api") return success({ theme: "default" });
    if (args[0] === "auth") {
      return {
        status: 0,
        stdout: JSON.stringify({
          identities: { user: { openId: "ou_TestAuthor" } },
        }),
        stderr: "",
      };
    }
    payloads.push(JSON.parse(data ?? ""));
    return empty;
  });

  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        wikiBoardUrl,
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(runLark.mock.calls.map(([args]) => args.slice(0, 2))).toEqual([
    [
      "api",
      "GET",
    ],
    [
      "auth",
      "status",
    ],
    [
      "whiteboard",
      "+update",
    ],
  ]);
  expect(payloads).toMatchObject([
    {
      nodes: [
        { type: "sticky_note", sticky_note: { user_id: "ou_TestAuthor" } },
      ],
    },
  ]);
  expect(stdout).not.toHaveBeenCalled();
});

test("to-lark creates and imports a document board with stable retry tokens", async () => {
  await writeScene([element("asset", "image", { fileId: "source" })], {
    source: { dataURL: `data:image/png;base64,${PNG}` },
  });
  const creationTokens: string[] = [];
  const updateTokens: string[] = [];
  const uploadedPayloads: unknown[] = [];

  for (const mediaToken of [
    "firstMediaToken",
    "secondMediaToken",
  ]) {
    runLark.mockImplementation(async (args, data) => {
      if (args[0] === "api") {
        creationTokens.push(JSON.parse(option(args, "--params")).client_token);
        return success({
          children: [
            {
              block_type: 43,
              block_id: "doxcnTest",
              board: { token: "wbcnTest" },
            },
          ],
        });
      }
      if (args[0] === "docs") {
        return success({ file_token: mediaToken });
      }
      updateTokens.push(option(args, "--idempotent-token"));
      uploadedPayloads.push(JSON.parse(data ?? ""));
      return empty;
    });
    expect(
      await runCli(
        [
          "to-lark",
          "-i",
          input,
          "-o",
          docTarget,
        ],
        dependencies,
      ),
    ).toBe(0);
  }

  expect(stdout).not.toHaveBeenCalled();
  expect(stderr).toHaveBeenCalledWith(
    expect.stringContaining(`${docTarget}#doxcnTest`),
  );
  expect(runLark.mock.calls.map(([args]) => args[0])).toEqual([
    "api",
    "docs",
    "whiteboard",
    "api",
    "docs",
    "whiteboard",
  ]);
  expect(uploadedPayloads).toMatchObject([
    { nodes: [{ type: "image", image: { token: "firstMediaToken" } }] },
    { nodes: [{ type: "image", image: { token: "secondMediaToken" } }] },
  ]);
  for (const [
    first,
    retry,
  ] of [
    creationTokens,
    updateTokens,
  ]) {
    expect(first).toMatch(
      /^[\da-f]{8}-[\da-f]{4}-5[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
    );
    expect(retry).toBe(first);
  }
});

test("to-lark leaves a document untouched when an embedded image is missing", async () => {
  await writeScene([element("asset", "image", { fileId: "missing" })]);
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        docTarget,
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(stderr).toHaveBeenCalledWith(
    expect.stringContaining("missing embedded image file"),
  );
  expect(runLark).not.toHaveBeenCalled();
});

test("to-lark writes to an anchored whiteboard without creating another block", async () => {
  await writeScene([element("a", "rectangle")]);
  const updatedTokens: string[] = [];
  runLark.mockImplementation(async (args) => {
    if (args[0] === "api") {
      return success({
        block: {
          block_id: "doxcnTest",
          block_type: 43,
          board: { token: "wbcnTest" },
        },
      });
    }
    updatedTokens.push(option(args, "--whiteboard-token"));
    return empty;
  });
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        `${docTarget}#doxcnTest`,
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(updatedTokens).toEqual(["wbcnTest"]);
  expect(stdout).not.toHaveBeenCalled();
  expect(runLark.mock.calls.map(([args]) => args.slice(0, 2))).toEqual([
    [
      "api",
      "GET",
    ],
    [
      "whiteboard",
      "+update",
    ],
  ]);
});

test("to-lark uploads a scene's native image and removes the staged file", async () => {
  await writeScene(
    [element("asset", "image", { x: 80, y: 100, fileId: "source" })],
    {
      source: { dataURL: `data:image/png;base64,${PNG}` },
    },
  );
  let stagedFile = "";
  let stagedContents: Buffer | undefined;
  const payloads: unknown[] = [];
  runLark.mockImplementation(async (args, data) => {
    if (args[0] === "api") return success({ theme: "default" });
    if (args[0] === "docs") {
      stagedFile = option(args, "--file");
      stagedContents = await readFile(join(directory, stagedFile));
      return success({ file_token: "assetToken" });
    }
    payloads.push(JSON.parse(data ?? ""));
    return empty;
  });
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        boardUrl,
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(runLark.mock.calls.map(([args]) => args.slice(0, 2))).toEqual([
    [
      "api",
      "GET",
    ],
    [
      "docs",
      "+media-upload",
    ],
    [
      "whiteboard",
      "+update",
    ],
  ]);
  expect(isAbsolute(stagedFile)).toBe(false);
  expect(stagedContents).toEqual(pixels);
  expect(payloads).toMatchObject([
    {
      nodes: [{ type: "image", x: 80, y: 100, image: { token: "assetToken" } }],
    },
  ]);
  await expect(readFile(stagedFile)).rejects.toMatchObject({ code: "ENOENT" });
});

test("to-lark forwards Lark output to stderr without dumping JSON to stdout", async () => {
  await writeScene([element("a", "rectangle")]);
  runLark.mockImplementation(async (args) => {
    if (args[0] === "api") return success({ theme: "default" });
    return {
      status: 7,
      stdout: "lark response\n",
      stderr: "lark error\n",
    };
  });
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        boardUrl,
      ],
      dependencies,
    ),
  ).toBe(7);
  expect(stdout).not.toHaveBeenCalled();
  expect(stderr.mock.calls.flat()).toEqual([
    "lark response\n",
    "lark error\n",
  ]);
});

test("to-lark writes an exclusive local output file", async () => {
  await writeScene([element("a", "rectangle")]);
  const output = join(directory, "nodes.json");
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        output,
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(JSON.parse(await readFile(output, "utf8"))).toMatchObject({
    nodes: [{ type: "composite_shape" }],
  });
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        output,
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(stderr).toHaveBeenCalledWith(
    expect.stringContaining("output already exists"),
  );
  expect(stdout).not.toHaveBeenCalled();
  expect(runLark).not.toHaveBeenCalled();
});

test("to-excalidraw converts a local raw node JSON file to stdout and exclusive file", async () => {
  const nodesFile = join(directory, "raw.nodes.json");
  await writeFile(
    nodesFile,
    JSON.stringify({
      nodes: [
        {
          id: "o1:1",
          type: "composite_shape",
          x: 10,
          y: 20,
          width: 120,
          height: 60,
          angle: 0,
          z_index: 1,
          composite_shape: { type: "round_rect" },
          text: { text: "你好", font_size: 20 },
        },
      ],
    }),
  );

  expect(
    await runCli(
      [
        "to-excalidraw",
        "-i",
        nodesFile,
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(JSON.parse(stdout.mock.calls.flat().join(""))).toMatchObject({
    type: "excalidraw",
    version: 2,
    elements: [
      { id: "o1:1", type: "rectangle", x: 10, y: 20, roundness: { type: 3 } },
      { type: "text", text: "你好", containerId: "o1:1" },
    ],
  });

  stdout.mockClear();
  const output = join(directory, "scene.excalidraw");
  expect(
    await runCli(
      [
        "to-excalidraw",
        "-i",
        nodesFile,
        "-o",
        output,
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(JSON.parse(await readFile(output, "utf8"))).toMatchObject({
    type: "excalidraw",
    version: 2,
  });
  expect(stdout).not.toHaveBeenCalled();

  expect(
    await runCli(
      [
        "to-excalidraw",
        "-i",
        nodesFile,
        "-o",
        output,
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(stderr).toHaveBeenCalledWith(
    expect.stringContaining("output already exists"),
  );
  expect(runLark).not.toHaveBeenCalled();
});

test("to-excalidraw queries Feishu whiteboard, downloads images via relative path, and cleans up", async () => {
  let downloadTarget = "";
  runLark.mockImplementation(async (args) => {
    if (args[0] === "api") {
      return success({ theme: "default" });
    }
    if (args[0] === "whiteboard" && args[1] === "+query") {
      return success({
        nodes: [
          {
            id: "i1:1",
            type: "image",
            x: 40,
            y: 50,
            width: 320,
            height: 180,
            angle: 0,
            z_index: 1,
            image: { token: "mediaToken1" },
          },
        ],
      });
    }
    if (args[0] === "docs" && args[1] === "+media-download") {
      downloadTarget = option(args, "--output");
      await writeFile(join(directory, downloadTarget), pixels);
      return success({
        content_type: "application/octet-stream",
        saved_path: downloadTarget,
        size_bytes: pixels.length,
      });
    }
    throw new Error(`Unexpected Lark CLI command: ${args.join(" ")}`);
  });

  expect(
    await runCli(
      [
        "to-excalidraw",
        "-i",
        wikiBoardUrl,
      ],
      dependencies,
    ),
  ).toBe(0);

  const exported = JSON.parse(stdout.mock.calls.flat().join("")) as {
    elements: { type: string; fileId: string }[];
    files: Record<string, { mimeType: string; dataURL: string }>;
  };
  expect(exported.elements).toHaveLength(1);
  const fileId = exported.elements[0]?.fileId ?? "";
  expect(exported.files[fileId]).toMatchObject({
    mimeType: "image/png",
    dataURL: `data:image/png;base64,${PNG}`,
  });
  expect(isAbsolute(downloadTarget)).toBe(false);
  await expect(readFile(join(directory, downloadTarget))).rejects.toMatchObject(
    {
      code: "ENOENT",
    },
  );
  expect(runLark.mock.calls.map(([args]) => args.slice(0, 2))).toEqual([
    [
      "api",
      "GET",
    ],
    [
      "whiteboard",
      "+query",
    ],
    [
      "docs",
      "+media-download",
    ],
  ]);
});

test("to-excalidraw rejects plain document links and remote output URLs", async () => {
  expect(
    await runCli(
      [
        "to-excalidraw",
        "-i",
        docTarget,
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(stderr.mock.calls.flat().join("")).toContain("blockToken");

  stderr.mockClear();
  expect(
    await runCli(
      [
        "to-excalidraw",
        "-i",
        boardUrl,
        "-o",
        docTarget,
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(stderr.mock.calls.flat().join("")).toContain(
    "remote output URLs are not supported by to-excalidraw",
  );
  expect(runLark).not.toHaveBeenCalled();
});

test("offline to-lark converts stickynote without invoking lark-cli or embedding user_id", async () => {
  await writeScene([element("note", "stickynote")]);

  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(runLark).not.toHaveBeenCalled();
  const output = JSON.parse(stdout.mock.calls.flat().join("")) as {
    nodes: { type: string; sticky_note?: Record<string, unknown> }[];
  };
  expect(output.nodes[0]).toMatchObject({
    type: "sticky_note",
    sticky_note: { show_author_info: false },
  });
  expect(output.nodes[0]?.sticky_note).not.toHaveProperty("user_id");
});

test("to-lark strips stale blockId query parameters from printed whiteboard URL", async () => {
  await writeScene([element("box", "rectangle")]);
  runLark.mockImplementation(async (args) => {
    if (args[0] === "api" && args[1] === "GET") {
      return success({ block: { block_id: "Text1", block_type: 2 } });
    }
    if (args[0] === "api" && args[1] === "POST") {
      return success({
        children: [
          {
            block_id: "NewBoardBlock",
            block_type: 43,
            board: { token: "wbcnNew" },
          },
        ],
      });
    }
    return empty;
  });

  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        `${docTarget}?from=copy&blockId=Text1`,
      ],
      dependencies,
    ),
  ).toBe(0);
  expect(stderr.mock.calls.flat().join("")).toContain(
    `Whiteboard: ${docTarget}?from=copy#NewBoardBlock\n`,
  );
});

test("to-lark fails on missing input file before calling lark-cli even for /board/ targets", async () => {
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        join(directory, "missing.excalidraw"),
        "-o",
        boardUrl,
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(runLark).not.toHaveBeenCalled();
});

test("to-excalidraw rejects saved_path escaping temp directory and cleans up on error", async () => {
  const outsideFile = join(directory, "secret.txt");
  await writeFile(outsideFile, "secret");
  runLark.mockImplementation(async (args) => {
    if (args[0] === "api") return success({ theme: "default" });
    if (args[0] === "whiteboard" && args[1] === "+query") {
      return success({
        nodes: [
          {
            id: "i1:1",
            type: "image",
            x: 0,
            y: 0,
            width: 50,
            height: 50,
            image: { token: "tok1" },
          },
        ],
      });
    }
    if (args[0] === "docs" && args[1] === "+media-download") {
      return success({ saved_path: outsideFile });
    }
    throw new Error(`Unexpected: ${args.join(" ")}`);
  });

  expect(
    await runCli(
      [
        "to-excalidraw",
        "-i",
        wikiBoardUrl,
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(stderr.mock.calls.flat().join("")).toContain(
    "escaped temporary directory",
  );
  const leftover = (await readdir(directory)).filter((name) =>
    name.startsWith(".feishu-assets-"),
  );
  expect(leftover).toEqual([]);
});

test("checkOutput rejects broken symlinks and missing parent directories before calling lark-cli", async () => {
  await writeScene([element("box", "rectangle")]);
  const brokenLink = join(directory, "broken.json");
  await symlink(join(directory, "does-not-exist"), brokenLink);

  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        brokenLink,
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(stderr.mock.calls.flat().join("")).toContain("output already exists");

  stderr.mockClear();
  expect(
    await runCli(
      [
        "to-lark",
        "-i",
        input,
        "-o",
        join(directory, "missing-dir", "out.json"),
      ],
      dependencies,
    ),
  ).toBe(1);
  expect(runLark).not.toHaveBeenCalled();

  expect(await runCli([], dependencies)).toBe(2);
});
