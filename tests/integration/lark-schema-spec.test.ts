import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, test } from "vitest";

import {
  flattenJsonSchema,
  loadSchemaDir,
  type InspectedSchemaType,
  type JsonSchemaObject,
} from "../helpers/schemas/json-schema.js";
import {
  BASE_NODE_FIELDS,
  EXTRA_SCHEMA_ENUM_VALUES,
  EXTRA_SCHEMA_FIELDS,
  MODELED_NODE_SCHEMAS,
  OMITTED_SPEC_ENUM_VALUES,
  OMITTED_SPEC_FIELDS,
  READ_ONLY_EXCEPTIONS,
  UNMODELED_NODE_TYPES,
  UNMODELED_TOP_LEVEL_FIELDS,
} from "../helpers/schemas/lark-rules.js";
import {
  loadLarkBoardNodeSpec,
  type LarkBoardNodeSpec,
  type SpecFlatField,
  type SpecTypeDesc,
} from "../helpers/schemas/lark-spec.js";
import {
  collectStaleRuleErrors,
  matchesPathPrefix,
} from "../helpers/schemas/rules.js";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const larkSchemaDir = join(repoRoot, "schemas/lark");

function effectiveSchemaTypes(schemaType: InspectedSchemaType): string[] {
  if (schemaType.types.length > 0) {
    return [...schemaType.types];
  }
  if (schemaType.constValue !== undefined && schemaType.constValue !== null) {
    return [typeof schemaType.constValue];
  }
  return [];
}

function isTypeCompatible(
  specType: SpecTypeDesc,
  schemaType: InspectedSchemaType,
): boolean {
  if (schemaType.nullable) {
    return false;
  }
  const actual = effectiveSchemaTypes(schemaType);
  if (actual.length === 0) {
    return false;
  }

  switch (specType.kind) {
    case "string":
      return actual.length === 1 && actual[0] === "string";
    case "number":
      return actual.every((t) => t === "number" || t === "integer");
    case "boolean":
      return actual.length === 1 && actual[0] === "boolean";
    case "object":
      return actual.length === 1 && actual[0] === "object";
    case "array":
      if (actual.length !== 1 || actual[0] !== "array") {
        return false;
      }
      if (!specType.element) {
        return true;
      }
      if (!schemaType.arrayItem) {
        return false;
      }
      return isTypeCompatible(specType.element, schemaType.arrayItem);
    case "enum": {
      const vals = specType.enumValues ?? [];
      if (vals.length === 0) {
        return false;
      }
      if (vals.every((v) => typeof v === "string")) {
        return actual.length === 1 && actual[0] === "string";
      }
      if (vals.every((v) => typeof v === "number")) {
        return actual.every((t) => t === "number" || t === "integer");
      }
      return false;
    }
    case "other":
      return false;
  }
}

describe("schemas/lark sync with official Feishu Board v1 specification", () => {
  let spec: LarkBoardNodeSpec;
  let schemas: Map<string, JsonSchemaObject>;

  beforeAll(async () => {
    [
      spec,
      schemas,
    ] = await Promise.all([
      loadLarkBoardNodeSpec(),
      loadSchemaDir(larkSchemaDir),
    ]);
  });

  test("loads board.v1.whiteboardNode list and create definitions from upstream spec", () => {
    expect(spec.sourceVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(spec.listFlat.size).toBeGreaterThan(400);
    expect(spec.createFlat.size).toBeGreaterThan(400);
    expect(spec.listFlat.get("type")?.type.kind).toBe("enum");
    expect(spec.createFlat.get("type")?.type.kind).toBe("enum");
  });

  test("covers 100% of official node types across modeled schemas and unmodeledNode", () => {
    const listTypes = (spec.listFlat.get("type")?.type.enumValues ?? []).map(
      String,
    );
    const createTypes = (
      spec.createFlat.get("type")?.type.enumValues ?? []
    ).map(String);
    expect([...listTypes].sort()).toEqual([...createTypes].sort());

    const modeledTypes = Object.values(MODELED_NODE_SCHEMAS).map(
      (entry) => entry.nodeType,
    );
    const unmodeledTypes = Object.keys(UNMODELED_NODE_TYPES);

    // No overlap between modeled and unmodeled lists.
    const overlap = modeledTypes.filter((t) => unmodeledTypes.includes(t));
    expect(overlap).toEqual([]);

    // Exact partition of official node types.
    expect(
      [
        ...modeledTypes,
        ...unmodeledTypes,
      ].sort(),
    ).toEqual([...listTypes].sort());

    // Verify whiteboard-nodes.schema.json wires every modeled schema and exact unmodeled enum.
    const rootSchema = schemas.get("whiteboard-nodes.schema.json");
    expect(rootSchema).toBeDefined();

    const unmodeledEnum =
      rootSchema?.$defs?.unmodeledNode?.properties?.type?.enum?.map(String) ??
      [];
    expect([...unmodeledEnum].sort()).toEqual([...unmodeledTypes].sort());

    const rawNodeOneOf = rootSchema?.$defs?.node?.oneOf ?? [];
    const nodeOneOfRefs = rawNodeOneOf
      .map((branch) => branch.$ref)
      .filter((ref): ref is string => typeof ref === "string");
    expect(nodeOneOfRefs).toHaveLength(rawNodeOneOf.length);
    expect([...nodeOneOfRefs].sort()).toEqual(
      [
        "#/$defs/unmodeledNode",
        ...Object.keys(MODELED_NODE_SCHEMAS).map((file) => `./${file}`),
      ].sort(),
    );

    // Verify every dedicated schema file in schemas/lark/ is accounted for.
    const expectedFiles = new Set([
      "common.schema.json",
      "whiteboard-nodes.schema.json",
      ...Object.keys(MODELED_NODE_SCHEMAS),
    ]);
    expect([...schemas.keys()].sort()).toEqual([...expectedFiles].sort());
  });

  test("partitions 100% of top-level WhiteboardNode fields and checks create/list nested parity", () => {
    const specListTopLevel = Object.keys(spec.listNode.properties ?? {}).sort();
    const specCreateTopLevel = Object.keys(
      spec.createNode.properties ?? {},
    ).sort();

    // Every create top-level field must also exist in list.
    const createOnlyTopLevel = specCreateTopLevel.filter(
      (field) => !specListTopLevel.includes(field),
    );
    expect(createOnlyTopLevel).toEqual([]);

    // Every create nested path must also exist in list (no silent write-only nested drift).
    const createOnlyNested = [...spec.createFlat.keys()].filter(
      (path) => !spec.listFlat.has(path),
    );
    expect(createOnlyNested).toEqual([]);

    const modeledTopLevel = new Set<string>(BASE_NODE_FIELDS);
    for (const config of Object.values(MODELED_NODE_SCHEMAS)) {
      for (const field of config.extraTopLevelFields) {
        modeledTopLevel.add(field);
      }
    }

    const unmodeledFields = Object.keys(UNMODELED_TOP_LEVEL_FIELDS);
    const overlap = unmodeledFields.filter((f) => modeledTopLevel.has(f));
    expect(overlap).toEqual([]);

    expect(
      [
        ...modeledTopLevel,
        ...unmodeledFields,
      ].sort(),
    ).toEqual(specListTopLevel);
  });

  test("aligns top-level create/list payload fields in whiteboard-nodes.schema.json with upstream spec", () => {
    const rootSchema = schemas.get("whiteboard-nodes.schema.json");
    expect(rootSchema?.oneOf).toHaveLength(2);

    const createBranchProps = Object.keys(
      rootSchema?.oneOf?.[0]?.properties ?? {},
    ).sort();
    expect(createBranchProps).toEqual([...spec.createPayloadKeys]);

    const listDataProps = Object.keys(
      rootSchema?.oneOf?.[1]?.properties?.data?.properties ?? {},
    ).sort();
    expect(listDataProps).toEqual([...spec.listDataKeys]);
  });

  test("matches every modeled schema's fields, types, enums, requiredness, create parity, and readOnly flags", () => {
    const usedOmittedFields = new Set<string>();
    const usedExtraFields = new Set<string>();
    const usedOmittedEnums = new Set<string>();
    const usedExtraEnums = new Set<string>();
    const usedReadOnlyExceptions = new Set<string>();

    const errors: string[] = [];

    for (const [
      schemaFile,
      config,
    ] of Object.entries(MODELED_NODE_SCHEMAS)) {
      const schema = schemas.get(schemaFile);
      if (!schema) {
        errors.push(`Missing schema file: ${schemaFile}`);
        continue;
      }

      const flatSchema = flattenJsonSchema(schema, schemaFile, schemas);
      const allowedTopLevel = [
        ...BASE_NODE_FIELDS,
        ...config.extraTopLevelFields,
      ];

      // 1. Verify top-level properties declared by this schema match its allowlist.
      const actualTopLevel = [...flatSchema.keys()]
        .filter((path) => !path.includes(".") && !path.includes("[]"))
        .sort();
      const expectedTopLevel = [...allowedTopLevel].sort();
      if (JSON.stringify(actualTopLevel) !== JSON.stringify(expectedTopLevel)) {
        errors.push(
          `${schemaFile}: top-level properties mismatch (expected=${expectedTopLevel.join(",")}, actual=${actualTopLevel.join(",")})`,
        );
      }

      // 2. Verify node discriminator const matches declared nodeType.
      const typeField = flatSchema.get("type");
      if (typeField?.constValue !== config.nodeType) {
        errors.push(
          `${schemaFile}: expected type.const === '${config.nodeType}', got '${String(typeField?.constValue)}'`,
        );
      }

      // 3. Collect all upstream fields scoped to this node schema's top-level fields.
      const expectedSpecFields = new Map<string, SpecFlatField>();
      for (const [
        path,
        field,
      ] of spec.listFlat) {
        if (allowedTopLevel.some((top) => matchesPathPrefix(path, top))) {
          expectedSpecFields.set(path, field);
        }
      }

      // 4. Every upstream field must either exist in the schema or be explicitly omitted.
      for (const [
        path,
        specField,
      ] of expectedSpecFields) {
        const ruleKey = `${schemaFile}:${path}`;
        const schemaField = flatSchema.get(path);

        if (!schemaField) {
          if (ruleKey in OMITTED_SPEC_FIELDS) {
            usedOmittedFields.add(ruleKey);
          } else {
            errors.push(
              `${schemaFile}: missing upstream field '${path}' (kind=${specField.type.kind})`,
            );
          }
          continue;
        }

        if (ruleKey in OMITTED_SPEC_FIELDS) {
          errors.push(
            `${schemaFile}: '${path}' is listed in OMITTED_SPEC_FIELDS but still exists in schema`,
          );
        }

        // Bidirectional type compatibility (including non-vacuous array items).
        if (!isTypeCompatible(specField.type, schemaField)) {
          errors.push(
            `${schemaFile}: incompatible type at '${path}' (spec=${specField.type.kind}, schema=${schemaField.types.join("|")})`,
          );
        }

        // Enum synchronization with strict === equality (skip top-level `type`, which uses `const`).
        if (specField.type.kind === "enum" && path !== "type") {
          const specVals = specField.type.enumValues ?? [];
          const schemaVals = schemaField.enumValues;

          if (!schemaVals || schemaVals.length === 0) {
            errors.push(
              `${schemaFile}: '${path}' is an enum in upstream spec [${specVals.join(", ")}] but schema has no enum`,
            );
          } else {
            for (const val of specVals) {
              const enumKey = `${schemaFile}:${path}:${String(val)}`;
              if (!schemaVals.some((v) => v === val)) {
                if (enumKey in OMITTED_SPEC_ENUM_VALUES) {
                  usedOmittedEnums.add(enumKey);
                } else {
                  errors.push(
                    `${schemaFile}: '${path}' missing upstream enum value ${JSON.stringify(val)}`,
                  );
                }
              }
            }
            for (const val of schemaVals) {
              const enumKey = `${schemaFile}:${path}:${String(val)}`;
              if (!specVals.some((v) => v === val)) {
                if (enumKey in EXTRA_SCHEMA_ENUM_VALUES) {
                  usedExtraEnums.add(enumKey);
                } else {
                  errors.push(
                    `${schemaFile}: '${path}' has non-spec enum value ${JSON.stringify(val)}`,
                  );
                }
              }
            }
          }
        }

        // Requiredness check against upstream list spec.
        if (!specField.optional && !schemaField.required) {
          errors.push(
            `${schemaFile}: '${path}' is required in upstream list spec but optional in schema`,
          );
        }

        // Cross-check upstream create spec for type, enum, and requiredness parity.
        const createField = spec.createFlat.get(path);
        if (createField) {
          if (!isTypeCompatible(createField.type, schemaField)) {
            errors.push(
              `${schemaFile}: incompatible create type at '${path}' (create=${createField.type.kind}, schema=${schemaField.types.join("|")})`,
            );
          }
          if (createField.type.kind === "enum" && path !== "type") {
            const createVals = createField.type.enumValues ?? [];
            const schemaVals = schemaField.enumValues ?? [];
            for (const val of createVals) {
              const enumKey = `${schemaFile}:${path}:${String(val)}`;
              if (
                !schemaVals.some((v) => v === val) &&
                !(enumKey in OMITTED_SPEC_ENUM_VALUES)
              ) {
                errors.push(
                  `${schemaFile}: '${path}' missing upstream create enum value ${JSON.stringify(val)}`,
                );
              }
            }
          }
          if (!createField.optional && !schemaField.required) {
            errors.push(
              `${schemaFile}: '${path}' is required in upstream create spec but optional in schema`,
            );
          }
        }

        // ReadOnly alignment: compare presence in upstream `create` vs schema `readOnly`.
        // Descendants of a readOnly parent inherit readOnly automatically.
        const specReadOnly = !createField;
        const parentPath = path.includes(".")
          ? path.slice(0, path.lastIndexOf(".")).replace(/\[\]$/, "")
          : undefined;
        const parentSpecReadOnly = parentPath
          ? !spec.createFlat.has(parentPath)
          : false;

        if (!parentSpecReadOnly && specReadOnly !== schemaField.readOnly) {
          if (ruleKey in READ_ONLY_EXCEPTIONS) {
            usedReadOnlyExceptions.add(ruleKey);
          } else {
            errors.push(
              `${schemaFile}: readOnly mismatch at '${path}' (specListOnly=${String(specReadOnly)}, schemaReadOnly=${String(schemaField.readOnly)})`,
            );
          }
        }
      }

      // 5. Every schema field must exist in upstream spec or be explicitly registered.
      for (const path of flatSchema.keys()) {
        if (!expectedSpecFields.has(path)) {
          const ruleKey = `${schemaFile}:${path}`;
          if (ruleKey in EXTRA_SCHEMA_FIELDS) {
            usedExtraFields.add(ruleKey);
          } else {
            errors.push(
              `${schemaFile}: extra field '${path}' does not exist in upstream spec`,
            );
          }
        }
      }
    }

    // 6. Fail on stale rule entries so exceptions never rot.
    errors.push(
      ...collectStaleRuleErrors(
        OMITTED_SPEC_FIELDS,
        usedOmittedFields,
        "OMITTED_SPEC_FIELDS",
      ),
      ...collectStaleRuleErrors(
        EXTRA_SCHEMA_FIELDS,
        usedExtraFields,
        "EXTRA_SCHEMA_FIELDS",
      ),
      ...collectStaleRuleErrors(
        OMITTED_SPEC_ENUM_VALUES,
        usedOmittedEnums,
        "OMITTED_SPEC_ENUM_VALUES",
      ),
      ...collectStaleRuleErrors(
        EXTRA_SCHEMA_ENUM_VALUES,
        usedExtraEnums,
        "EXTRA_SCHEMA_ENUM_VALUES",
      ),
      ...collectStaleRuleErrors(
        READ_ONLY_EXCEPTIONS,
        usedReadOnlyExceptions,
        "READ_ONLY_EXCEPTIONS",
      ),
    );

    expect(errors).toEqual([]);
  });
});
