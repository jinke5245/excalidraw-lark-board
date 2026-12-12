import { Command, CommanderError } from "commander";
import packageJson from "../../package.json" with { type: "json" };
import { runLark } from "../lark/client.js";
import type { CliDependencies } from "./io.js";
import { runToExcalidraw, type ToExcalidrawOptions } from "./to-excalidraw.js";
import { runToLark, type ToLarkOptions } from "./to-lark.js";

export type { CliDependencies } from "./io.js";

const defaultDependencies: CliDependencies = {
  runLark,
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
};

/** Runs the non-interactive CLI with user arguments, returning a process exit code. */
export async function runCli(
  argv: readonly string[],
  dependencies: CliDependencies = defaultDependencies,
): Promise<number> {
  let status = 0;
  const outputConfig = {
    writeOut: dependencies.stdout,
    writeErr: dependencies.stderr,
  };
  const program = new Command()
    .name("lark-excalidraw")
    .version(packageJson.version)
    .description("Convert between Excalidraw scenes and Feishu whiteboards.")
    .configureOutput(outputConfig)
    .exitOverride();

  program
    .command("to-lark")
    .description(
      "Convert an Excalidraw scene to Feishu whiteboard nodes or import it to Feishu.",
    )
    .requiredOption("-i, --input <source>", "local Excalidraw scene file")
    .option(
      "-o, --output <target>",
      "output JSON file path or Feishu document/whiteboard URL (default: stdout)",
    )
    .configureOutput(outputConfig)
    .exitOverride()
    .action(async (options: ToLarkOptions) => {
      status = await runToLark(options, dependencies);
    });

  program
    .command("to-excalidraw")
    .description(
      "Convert a Feishu whiteboard or local raw node JSON file to an Excalidraw scene.",
    )
    .requiredOption(
      "-i, --input <source>",
      "Feishu whiteboard URL or local raw node JSON file",
    )
    .option(
      "-o, --output <target>",
      "output Excalidraw file path (default: stdout)",
    )
    .configureOutput(outputConfig)
    .exitOverride()
    .action(async (options: ToExcalidrawOptions) => {
      status = await runToExcalidraw(options, dependencies);
    });

  try {
    await program.parseAsync(argv, { from: "user" });
    return status;
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode === 0 ? 0 : 2;
    dependencies.stderr(
      `Error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 1;
  }
}
