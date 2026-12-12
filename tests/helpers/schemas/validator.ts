import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";

const DRAFT_2020_12_META = "https://json-schema.org/draft/2020-12/schema";
const CANONICAL_ID_PREFIX =
  "https://jinke5245.github.io/lark-excalidraw/schemas/";

/** Recursively lists sorted files ending with `suffix` under `directory`. */
export async function listFiles(
  directory: string,
  suffix: string,
): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFiles(fullPath, suffix)));
    } else if (entry.name.endsWith(suffix)) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

/**
 * Compiles all JSON Schemas in `schemaDir` under strict Ajv Draft 2020-12,
 * enforcing canonical `$schema` and `$id` conventions and catching unknown
 * schema keywords.
 */
export async function createSchemaValidator(
  schemaDir: string,
  entryFile: string,
): Promise<{ ajv: Ajv2020; validate: ValidateFunction; count: number }> {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    strictRequired: false,
    allowUnionTypes: true,
  });
  const dirName = basename(schemaDir);
  const files = await listFiles(schemaDir, ".schema.json");
  let entryId = "";

  for (const file of files) {
    const schema = JSON.parse(await readFile(file, "utf8")) as {
      $schema?: string;
      $id?: string;
    };
    const fileName = basename(file);
    if (schema.$schema !== DRAFT_2020_12_META) {
      throw new Error(
        `${file}: expected $schema '${DRAFT_2020_12_META}', got '${String(schema.$schema)}'`,
      );
    }
    const expectedId = `${CANONICAL_ID_PREFIX}${dirName}/${fileName}`;
    if (schema.$id !== expectedId) {
      throw new Error(
        `${file}: expected $id '${expectedId}', got '${String(schema.$id)}'`,
      );
    }
    ajv.addSchema(schema);
    if (file === join(schemaDir, entryFile)) {
      entryId = schema.$id;
    }
  }

  const validate = ajv.getSchema(entryId);
  if (!validate) {
    throw new Error(`Could not compile entry schema: ${entryFile}`);
  }
  return { ajv, validate, count: files.length };
}
