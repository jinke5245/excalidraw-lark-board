import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, test } from "vitest";

import {
  APP_STATE_EDITOR_ONLY_FIELDS,
  EXTRA_NULLABLE_FIELDS,
  EXTRA_SCHEMA_FIELDS,
  NESTED_REQUIRED_EXCEPTIONS,
  OMITTED_SPEC_FIELDS,
  TRANSIENT_ELEMENT_TYPES,
  WIDENED_ENUM_FIELDS,
} from "../helpers/schemas/excalidraw-rules.js";
import {
  loadExcalidrawElementSpec,
  loadLarkCustomDataSpec,
  type ExcalidrawElementSpec,
  type ExcalidrawFlatField,
  type ExcalidrawSpecKind,
  type ExcalidrawSpecType,
} from "../helpers/schemas/excalidraw-spec.js";
import {
  flattenJsonSchema,
  loadSchemaDir,
  type InspectedSchemaType,
  type JsonSchemaObject,
  type SchemaFlatField,
} from "../helpers/schemas/json-schema.js";
import {
  collectStaleRuleErrors,
  matchesPathPrefix,
} from "../helpers/schemas/rules.js";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const excalidrawSchemaDir = join(repoRoot, "schemas/excalidraw");
const sharedModelPath = join(repoRoot, "src/converter/shared/model.ts");

function effectiveSchemaTypes(schemaType: InspectedSchemaType): string[] {
  if (schemaType.types.length > 0) {
    return [...schemaType.types];
  }
  if (schemaType.constValue !== undefined && schemaType.constValue !== null) {
    return [typeof schemaType.constValue];
  }
  return [];
}

function allowedSchemaTypesForSpec(
  specType: ExcalidrawSpecType,
): Set<string> | null {
  if (specType.kinds.includes("any")) {
    return null;
  }
  const allowed = new Set<string>();
  for (const kind of specType.kinds) {
    switch (kind) {
      case "string":
        allowed.add("string");
        break;
      case "number":
        allowed.add("number");
        allowed.add("integer");
        break;
      case "boolean":
        allowed.add("boolean");
        break;
      case "object":
        allowed.add("object");
        break;
      case "array":
      case "tuple":
        allowed.add("array");
        break;
      case "enum": {
        const vals = specType.enumValues ?? [];
        if (vals.length > 0 && vals.every((v) => typeof v === "string")) {
          allowed.add("string");
        } else if (
          vals.length > 0 &&
          vals.every((v) => typeof v === "number")
        ) {
          allowed.add("number");
          allowed.add("integer");
        }
        break;
      }
    }
  }
  return allowed;
}

function tupleItemSlotMatches(
  slotTypes: readonly string[],
  expectedKinds: readonly ExcalidrawSpecKind[],
): boolean {
  if (slotTypes.length === 0) {
    return false;
  }
  const allowed = new Set<string>();
  for (const kind of expectedKinds) {
    if (kind === "any") return true;
    if (kind === "string") allowed.add("string");
    if (kind === "number") {
      allowed.add("number");
      allowed.add("integer");
    }
    if (kind === "boolean") allowed.add("boolean");
    if (kind === "object") allowed.add("object");
    if (kind === "array" || kind === "tuple") allowed.add("array");
  }
  return slotTypes.every((t) => allowed.has(t));
}

function schemaAllowsKind(
  kind: ExcalidrawSpecKind,
  schemaType: InspectedSchemaType,
  specType: ExcalidrawSpecType,
): boolean {
  const actual = effectiveSchemaTypes(schemaType);
  switch (kind) {
    case "any":
      return true;
    case "string":
      return actual.includes("string");
    case "number":
      return actual.includes("number") || actual.includes("integer");
    case "boolean":
      return actual.includes("boolean");
    case "object":
      return actual.includes("object");
    case "array":
      if (!actual.includes("array")) {
        return false;
      }
      if (!specType.arrayElement) {
        return true;
      }
      if (!schemaType.arrayItem) {
        return false;
      }
      return isTypeCompatible(specType.arrayElement, schemaType.arrayItem);
    case "tuple":
      if (!actual.includes("array")) {
        return false;
      }
      if (specType.tupleLength !== undefined) {
        if (
          schemaType.tupleLength !== specType.tupleLength ||
          schemaType.minItems !== specType.tupleLength ||
          schemaType.maxItems !== specType.tupleLength
        ) {
          return false;
        }
      }
      if (specType.tupleItemKinds && specType.tupleItemKinds.length > 0) {
        if (
          !schemaType.tupleItemTypes ||
          schemaType.tupleItemTypes.length !== schemaType.tupleLength
        ) {
          return false;
        }
        return schemaType.tupleItemTypes.every((slotTypes) =>
          tupleItemSlotMatches(slotTypes, specType.tupleItemKinds!),
        );
      }
      return true;
    case "enum": {
      const vals = specType.enumValues ?? [];
      if (vals.length === 0) {
        return false;
      }
      if (vals.every((v) => typeof v === "string")) {
        return actual.includes("string");
      }
      if (vals.every((v) => typeof v === "number")) {
        return actual.includes("number") || actual.includes("integer");
      }
      return false;
    }
  }
}

function isTypeCompatible(
  specType: ExcalidrawSpecType,
  schemaType: InspectedSchemaType,
): boolean {
  if (specType.kinds.length === 0) {
    return false;
  }
  const forward = specType.kinds.every((kind) =>
    schemaAllowsKind(kind, schemaType, specType),
  );
  if (!forward) {
    return false;
  }
  if (
    specType.constValue !== undefined &&
    schemaType.constValue !== specType.constValue
  ) {
    return false;
  }
  const allowed = allowedSchemaTypesForSpec(specType);
  if (allowed !== null) {
    const actual = effectiveSchemaTypes(schemaType);
    if (actual.length === 0 || !actual.every((t) => allowed.has(t))) {
      return false;
    }
  }
  return true;
}

function isNestedPath(path: string): boolean {
  return path.includes(".") || path.includes("[]");
}

function isOmittedSpecField(
  schemaFile: string,
  path: string,
  usedOmittedFields: Set<string>,
): boolean {
  for (const key of Object.keys(OMITTED_SPEC_FIELDS)) {
    const colon = key.indexOf(":");
    if (colon < 0) continue;
    const keyFile = key.slice(0, colon);
    const keyPath = key.slice(colon + 1);
    if (keyFile === schemaFile && matchesPathPrefix(path, keyPath)) {
      usedOmittedFields.add(key);
      return true;
    }
  }
  return false;
}

function isExtraFieldCovered(
  schemaFile: string,
  path: string,
  usedExtraFields: Set<string>,
): boolean {
  const exactKey = `${schemaFile}:${path}`;
  if (exactKey in EXTRA_SCHEMA_FIELDS) {
    usedExtraFields.add(exactKey);
    return true;
  }
  for (const key of Object.keys(EXTRA_SCHEMA_FIELDS)) {
    if (!key.startsWith("*:")) continue;
    const prefix = key.slice(2);
    if (matchesPathPrefix(path, prefix)) {
      usedExtraFields.add(key);
      return true;
    }
  }
  return false;
}

interface FieldCheckContext {
  errors: string[];
  usedExtraNullable: Set<string>;
  usedNestedRequiredExceptions: Set<string>;
  usedWidenedEnums: Set<string>;
}

function verifyFieldAgainstSpec(
  ruleKey: string,
  label: string,
  specField: ExcalidrawFlatField,
  schemaField: SchemaFlatField,
  options: { checkEnum: boolean; checkRequired: boolean },
  ctx: FieldCheckContext,
): void {
  // Bidirectional type compatibility (including array items & tuple slots/bounds).
  if (!isTypeCompatible(specField.type, schemaField)) {
    ctx.errors.push(
      `${label}: incompatible type (upstream=${specField.type.kinds.join("|")}, schema=${effectiveSchemaTypes(schemaField).join("|")})`,
    );
  }

  // Bidirectional nullability check.
  if (specField.type.nullable && !schemaField.nullable) {
    ctx.errors.push(
      `${label}: nullable in upstream spec but not nullable in schema`,
    );
  } else if (!specField.type.nullable && schemaField.nullable) {
    if (ruleKey in EXTRA_NULLABLE_FIELDS) {
      ctx.usedExtraNullable.add(ruleKey);
    } else {
      ctx.errors.push(
        `${label}: allows null in schema but is non-nullable in upstream spec`,
      );
    }
  }

  // Strict === enum synchronization.
  if (
    options.checkEnum &&
    specField.type.kinds.length === 1 &&
    specField.type.kinds[0] === "enum"
  ) {
    const specVals = specField.type.enumValues ?? [];
    const schemaVals = schemaField.enumValues;

    if (!schemaVals || schemaVals.length === 0) {
      if (ruleKey in WIDENED_ENUM_FIELDS) {
        ctx.usedWidenedEnums.add(ruleKey);
      } else {
        ctx.errors.push(
          `${label}: upstream enum [${specVals.join(", ")}] has no enum in schema`,
        );
      }
    } else {
      const missing = specVals.filter((v) => !schemaVals.some((s) => s === v));
      const extra = schemaVals.filter((v) => !specVals.some((s) => s === v));
      if (missing.length > 0) {
        ctx.errors.push(
          `${label}: missing upstream enum values [${missing.map((v) => JSON.stringify(v)).join(", ")}]`,
        );
      }
      if (extra.length > 0) {
        ctx.errors.push(
          `${label}: has non-upstream enum values [${extra.map((v) => JSON.stringify(v)).join(", ")}]`,
        );
      }
    }
  }

  // Requiredness check.
  if (options.checkRequired && !specField.optional && !schemaField.required) {
    if (ruleKey in NESTED_REQUIRED_EXCEPTIONS) {
      ctx.usedNestedRequiredExceptions.add(ruleKey);
    } else {
      ctx.errors.push(
        `${label}: required in upstream spec but optional in schema`,
      );
    }
  }
}

describe("schemas/excalidraw sync with upstream @excalidraw/element specification", () => {
  let spec: ExcalidrawElementSpec;
  let schemas: Map<string, JsonSchemaObject>;

  beforeAll(async () => {
    [
      spec,
      schemas,
    ] = await Promise.all([
      loadExcalidrawElementSpec(),
      loadSchemaDir(excalidrawSchemaDir),
    ]);
  });

  test("loads Excalidraw element, binary file, and constant definitions from upstream package", () => {
    expect(spec.sourceVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(spec.sceneTypeLiteral).toBe("excalidraw");
    expect(spec.sceneVersionLiteral).toBe(2);
    expect(spec.persistedElementTypes).toHaveLength(13);
    expect(spec.anyArrowheadValues).toHaveLength(18);
  });

  test("covers 100% of persisted Excalidraw element types and excludes only documented transient types", () => {
    const transientTypes = Object.keys(TRANSIENT_ELEMENT_TYPES);
    const expectedAll = [
      ...spec.persistedElementTypes,
      ...transientTypes,
    ].sort();
    expect(expectedAll).toEqual([...spec.allElementTypes].sort());

    const sceneSchema = schemas.get("scene.schema.json");
    expect(sceneSchema).toBeDefined();
    expect(sceneSchema?.properties?.type?.const).toBe(spec.sceneTypeLiteral);
    expect(sceneSchema?.properties?.version?.const).toBe(
      spec.sceneVersionLiteral,
    );

    const rawOneOf = sceneSchema?.$defs?.element?.oneOf ?? [];
    const oneOfRefs = rawOneOf
      .map((branch) => branch.$ref)
      .filter((ref): ref is string => typeof ref === "string");
    expect(oneOfRefs).toHaveLength(rawOneOf.length);
    const expectedRefs = spec.persistedElementTypes
      .map((typeName) => `./${typeName}.schema.json`)
      .sort();
    expect([...oneOfRefs].sort()).toEqual(expectedRefs);

    const expectedSchemaFiles = [
      "common.schema.json",
      "scene.schema.json",
      ...spec.persistedElementTypes.map(
        (typeName) => `${typeName}.schema.json`,
      ),
    ].sort();
    expect([...schemas.keys()].sort()).toEqual(expectedSchemaFiles);
  });

  test("matches every element, embeddedFile, and appState schema against upstream", () => {
    const usedOmittedFields = new Set<string>();
    const usedExtraFields = new Set<string>();
    const usedEditorOnlyAppState = new Set<string>();
    const ctx: FieldCheckContext = {
      errors: [],
      usedExtraNullable: new Set<string>(),
      usedNestedRequiredExceptions: new Set<string>(),
      usedWidenedEnums: new Set<string>(),
    };

    for (const elementType of spec.persistedElementTypes) {
      const schemaFile = `${elementType}.schema.json`;
      const schema = schemas.get(schemaFile);
      const specFields = spec.elementsByType.get(elementType);
      if (!schema || !specFields) {
        ctx.errors.push(`Missing schema or upstream spec for '${elementType}'`);
        continue;
      }

      const flatSchema = flattenJsonSchema(schema, schemaFile, schemas);

      // 1. Verify element discriminator const.
      const typeField = flatSchema.get("type");
      if (typeField?.constValue !== elementType) {
        ctx.errors.push(
          `${schemaFile}: expected type.const === '${elementType}', got '${String(typeField?.constValue)}'`,
        );
      }

      // 2. Verify every upstream field exists in schema (or is explicitly omitted).
      for (const [
        path,
        specField,
      ] of specFields) {
        const ruleKey = `${schemaFile}:${path}`;
        const schemaField = flatSchema.get(path);

        if (!schemaField) {
          if (!isOmittedSpecField(schemaFile, path, usedOmittedFields)) {
            ctx.errors.push(
              `${schemaFile}: missing upstream field '${path}' (kinds=${specField.type.kinds.join("|")}, nullable=${String(specField.type.nullable)})`,
            );
          }
          continue;
        }

        if (ruleKey in OMITTED_SPEC_FIELDS) {
          ctx.errors.push(
            `${schemaFile}: '${path}' is listed in OMITTED_SPEC_FIELDS but still exists in schema`,
          );
        }

        verifyFieldAgainstSpec(
          ruleKey,
          `${schemaFile}:${path}`,
          specField,
          schemaField,
          {
            checkEnum: path !== "type",
            checkRequired: isNestedPath(path),
          },
          ctx,
        );
      }

      // 3. Every schema field must exist in upstream spec or be explicitly registered.
      for (const path of flatSchema.keys()) {
        if (!specFields.has(path)) {
          if (!isExtraFieldCovered(schemaFile, path, usedExtraFields)) {
            ctx.errors.push(
              `${schemaFile}: extra field '${path}' does not exist in upstream spec`,
            );
          }
        }
      }
    }

    // 4. Verify BinaryFileData (`common.schema.json#/$defs/embeddedFile`) and `appState`.
    const commonSchema = schemas.get("common.schema.json");
    expect(commonSchema).toBeDefined();

    const embeddedFileDef = commonSchema?.$defs?.embeddedFile;
    expect(embeddedFileDef).toBeDefined();
    if (embeddedFileDef) {
      const flatFile = flattenJsonSchema(
        embeddedFileDef,
        "common.schema.json",
        schemas,
      );
      for (const [
        path,
        specField,
      ] of spec.binaryFileFields) {
        const schemaField = flatFile.get(path);
        const ruleKey = `common.schema.json:embeddedFile.${path}`;
        if (!schemaField) {
          ctx.errors.push(`common.schema.json: embeddedFile missing '${path}'`);
          continue;
        }
        verifyFieldAgainstSpec(
          ruleKey,
          `common.schema.json:embeddedFile.${path}`,
          specField,
          schemaField,
          { checkEnum: true, checkRequired: true },
          ctx,
        );
      }
      for (const path of flatFile.keys()) {
        if (!spec.binaryFileFields.has(path)) {
          ctx.errors.push(
            `common.schema.json: embeddedFile has unknown field '${path}'`,
          );
        }
      }
    }

    const appStateDef = commonSchema?.$defs?.appState;
    expect(appStateDef).toBeDefined();
    if (appStateDef) {
      const flatAppState = flattenJsonSchema(
        appStateDef,
        "common.schema.json",
        schemas,
      );
      for (const [
        path,
        schemaField,
      ] of flatAppState) {
        const specField = spec.elementsStateFields.get(path);
        if (!specField) {
          if (path in APP_STATE_EDITOR_ONLY_FIELDS) {
            usedEditorOnlyAppState.add(path);
          } else {
            ctx.errors.push(
              `common.schema.json: appState.${path} not found in ElementsState or APP_STATE_EDITOR_ONLY_FIELDS`,
            );
          }
          continue;
        }
        verifyFieldAgainstSpec(
          `common.schema.json:appState.${path}`,
          `common.schema.json:appState.${path}`,
          specField,
          schemaField,
          { checkEnum: true, checkRequired: false },
          ctx,
        );
      }
    }

    // 5. Verify ROUGHNESS range and ROUNDNESS values against @excalidraw/common constants.
    const baseRoughness =
      commonSchema?.$defs?.baseElement?.properties?.roughness;
    expect(baseRoughness?.minimum).toBe(Math.min(...spec.roughnessValues));
    expect(baseRoughness?.maximum).toBe(Math.max(...spec.roughnessValues));

    const roundnessObjBranch = commonSchema?.$defs?.roundness?.oneOf?.find(
      (b) => b.type === "object",
    );
    expect(roundnessObjBranch?.properties?.type?.enum).toEqual([
      ...spec.roundnessValues,
    ]);

    // 6. Fail on stale rule entries so exceptions never rot.
    ctx.errors.push(
      ...collectStaleRuleErrors(
        APP_STATE_EDITOR_ONLY_FIELDS,
        usedEditorOnlyAppState,
        "APP_STATE_EDITOR_ONLY_FIELDS",
      ),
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
        EXTRA_NULLABLE_FIELDS,
        ctx.usedExtraNullable,
        "EXTRA_NULLABLE_FIELDS",
      ),
      ...collectStaleRuleErrors(
        NESTED_REQUIRED_EXCEPTIONS,
        ctx.usedNestedRequiredExceptions,
        "NESTED_REQUIRED_EXCEPTIONS",
      ),
      ...collectStaleRuleErrors(
        WIDENED_ENUM_FIELDS,
        ctx.usedWidenedEnums,
        "WIDENED_ENUM_FIELDS",
      ),
    );

    expect(ctx.errors).toEqual([]);
  });

  test("synchronizes common.schema.json#/$defs/larkCustomData with src/converter/shared/model.ts", () => {
    const tsFields = loadLarkCustomDataSpec(sharedModelPath);
    const commonSchema = schemas.get("common.schema.json");
    const larkCustomDataDef = commonSchema?.$defs?.larkCustomData;
    expect(larkCustomDataDef).toBeDefined();
    expect(larkCustomDataDef?.additionalProperties).toBe(false);
    expect(larkCustomDataDef?.properties?.svg?.additionalProperties).toBe(
      false,
    );
    expect(larkCustomDataDef?.properties?.section?.additionalProperties).toBe(
      false,
    );

    const schemaFields = flattenJsonSchema(
      larkCustomDataDef!,
      "common.schema.json",
      schemas,
    );

    expect([...schemaFields.keys()].sort()).toEqual(
      [...tsFields.keys()].sort(),
    );

    const errors: string[] = [];
    for (const [
      path,
      tsField,
    ] of tsFields) {
      const schemaField = schemaFields.get(path);
      if (!schemaField) continue;
      if (!isTypeCompatible(tsField.type, schemaField)) {
        errors.push(
          `larkCustomData.${path}: type mismatch (ts=${tsField.type.kinds.join("|")}, schema=${effectiveSchemaTypes(schemaField).join("|")})`,
        );
      }
      if (tsField.type.nullable !== schemaField.nullable) {
        errors.push(`larkCustomData.${path}: nullability mismatch`);
      }
      if (!tsField.optional !== schemaField.required) {
        errors.push(
          `larkCustomData.${path}: requiredness mismatch (tsRequired=${String(!tsField.optional)}, schemaRequired=${String(schemaField.required)})`,
        );
      }
    }
    expect(errors).toEqual([]);
  });
});
