import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";

export interface JsonSchemaObject {
  $schema?: string;
  $id?: string;
  $ref?: string;
  $defs?: Record<string, JsonSchemaObject>;
  type?: string | readonly string[];
  const?: string | number | boolean | null;
  enum?: readonly (string | number | boolean | null)[];
  allOf?: readonly JsonSchemaObject[];
  anyOf?: readonly JsonSchemaObject[];
  oneOf?: readonly JsonSchemaObject[];
  properties?: Record<string, JsonSchemaObject>;
  required?: readonly string[];
  items?: JsonSchemaObject;
  prefixItems?: readonly JsonSchemaObject[];
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  readOnly?: boolean;
  additionalProperties?: boolean | JsonSchemaObject;
}

export interface InspectedSchemaType {
  nullable: boolean;
  readOnly: boolean;
  types: readonly string[];
  constValue: string | number | boolean | null | undefined;
  enumValues: readonly (string | number | boolean)[] | undefined;
  arrayItem: InspectedSchemaType | undefined;
  tupleLength: number | undefined;
  tupleItemTypes: readonly (readonly string[])[] | undefined;
  minItems: number | undefined;
  maxItems: number | undefined;
}

export interface SchemaFlatField extends InspectedSchemaType {
  path: string;
  required: boolean;
}

/** Loads every `*.schema.json` file in `schemaDir` into a filename-keyed map. */
export async function loadSchemaDir(
  schemaDir: string,
): Promise<Map<string, JsonSchemaObject>> {
  const entries = await readdir(schemaDir, { withFileTypes: true });
  const map = new Map<string, JsonSchemaObject>();
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".schema.json")) {
      const content = await readFile(join(schemaDir, entry.name), "utf8");
      map.set(entry.name, JSON.parse(content) as JsonSchemaObject);
    }
  }
  return map;
}

function decodePointerSegment(segment: string): string {
  return segment.replace(/~1/g, "/").replace(/~0/g, "~");
}

/** Resolves a local or sibling-file JSON Schema `$ref` with RFC 6901 unescaping. */
export function resolveRef(
  ref: string,
  currentFile: string,
  schemas: Map<string, JsonSchemaObject>,
): { node: JsonSchemaObject; file: string } {
  const [
    filePart,
    pointer,
  ] = ref.split("#");
  const targetFile = filePart ? basename(filePart) : currentFile;
  const root = schemas.get(targetFile);
  if (!root) {
    throw new Error(`Unresolved schema file ref '${ref}' from ${currentFile}`);
  }
  if (!pointer) {
    return { node: root, file: targetFile };
  }
  let current: unknown = root;
  for (const rawSegment of pointer.split("/").filter(Boolean)) {
    const segment = decodePointerSegment(rawSegment);
    if (!current || typeof current !== "object" || !(segment in current)) {
      throw new Error(`Unresolved JSON pointer '${ref}' from ${currentFile}`);
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return { node: current as JsonSchemaObject, file: targetFile };
}

/**
 * Resolves `$ref` chains with cycle detection while preserving Draft 2020-12
 * sibling keywords (such as `readOnly` alongside `$ref`).
 */
export function resolveSchemaNode(
  node: JsonSchemaObject,
  file: string,
  schemas: Map<string, JsonSchemaObject>,
  seen = new Set<string>(),
): { node: JsonSchemaObject; file: string; readOnly: boolean } {
  if (!node.$ref) {
    return { node, file, readOnly: Boolean(node.readOnly) };
  }
  const key = `${file}#${node.$ref}`;
  if (seen.has(key)) {
    throw new Error(`Cyclic JSON Schema $ref detected: ${key}`);
  }
  seen.add(key);
  const resolved = resolveRef(node.$ref, file, schemas);
  const nested = resolveSchemaNode(resolved.node, resolved.file, schemas, seen);
  return {
    node: nested.node,
    file: nested.file,
    readOnly: Boolean(node.readOnly) || nested.readOnly,
  };
}

interface InternalInspection extends InspectedSchemaType {
  objectBranches: { node: JsonSchemaObject; file: string; readOnly: boolean }[];
  arrayItemObjectBranches: {
    node: JsonSchemaObject;
    file: string;
    readOnly: boolean;
  }[];
}

function inspectNodeInternal(
  rawNode: JsonSchemaObject,
  file: string,
  schemas: Map<string, JsonSchemaObject>,
  inheritedReadOnly = false,
): InternalInspection {
  const resolved = resolveSchemaNode(rawNode, file, schemas);
  const { node, file: resolvedFile } = resolved;
  const readOnly = inheritedReadOnly || resolved.readOnly;

  let nullable = false;
  const types: string[] = [];
  let enumValues: (string | number | boolean)[] | undefined;
  let arrayItem: InspectedSchemaType | undefined;
  let tupleLength: number | undefined;
  let tupleItemTypes: readonly (readonly string[])[] | undefined;
  let minItems = node.minItems;
  let maxItems = node.maxItems;
  const objectBranches: InternalInspection["objectBranches"] = [];
  const arrayItemObjectBranches: InternalInspection["arrayItemObjectBranches"] =
    [];

  if (node.enum) {
    const nonNull: (string | number | boolean)[] = [];
    for (const value of node.enum) {
      if (value === null) {
        nullable = true;
      } else {
        nonNull.push(value);
      }
    }
    enumValues = nonNull;
    if (nonNull.length > 0 && nonNull.every((v) => typeof v === "string")) {
      types.push("string");
    } else if (
      nonNull.length > 0 &&
      nonNull.every((v) => typeof v === "number")
    ) {
      types.push("number");
    } else if (
      nonNull.length > 0 &&
      nonNull.every((v) => typeof v === "boolean")
    ) {
      types.push("boolean");
    }
  }

  if (typeof node.type === "string") {
    if (node.type === "null") {
      nullable = true;
    } else {
      types.push(node.type);
    }
  } else if (Array.isArray(node.type)) {
    for (const t of node.type) {
      if (t === "null") {
        nullable = true;
      } else {
        types.push(t);
      }
    }
  }

  if (node.prefixItems) {
    tupleLength = node.prefixItems.length;
    tupleItemTypes = node.prefixItems.map(
      (item) =>
        inspectNodeInternal(item, resolvedFile, schemas, readOnly).types,
    );
  }

  if (node.properties || node.allOf) {
    objectBranches.push({ node, file: resolvedFile, readOnly });
  }

  if (types.includes("array") && node.items) {
    const itemInspected = inspectNodeInternal(
      node.items,
      resolvedFile,
      schemas,
      readOnly,
    );
    arrayItem = {
      nullable: itemInspected.nullable,
      readOnly: itemInspected.readOnly,
      types: itemInspected.types,
      constValue: itemInspected.constValue,
      enumValues: itemInspected.enumValues,
      arrayItem: itemInspected.arrayItem,
      tupleLength: itemInspected.tupleLength,
      tupleItemTypes: itemInspected.tupleItemTypes,
      minItems: itemInspected.minItems,
      maxItems: itemInspected.maxItems,
    };
    arrayItemObjectBranches.push(...itemInspected.objectBranches);
  }

  for (const composite of [
    node.oneOf,
    node.anyOf,
  ]) {
    if (!composite) continue;
    for (const branch of composite) {
      const sub = inspectNodeInternal(branch, resolvedFile, schemas, readOnly);
      if (sub.nullable) nullable = true;
      for (const t of sub.types) {
        if (!types.includes(t)) types.push(t);
      }
      if (sub.enumValues) {
        enumValues = [
          ...(enumValues ?? []),
          ...sub.enumValues,
        ];
      }
      if (sub.arrayItem && !arrayItem) arrayItem = sub.arrayItem;
      if (sub.tupleLength !== undefined) tupleLength = sub.tupleLength;
      if (sub.tupleItemTypes !== undefined) tupleItemTypes = sub.tupleItemTypes;
      if (sub.minItems !== undefined && minItems === undefined) {
        minItems = sub.minItems;
      }
      if (sub.maxItems !== undefined && maxItems === undefined) {
        maxItems = sub.maxItems;
      }
      objectBranches.push(...sub.objectBranches);
      arrayItemObjectBranches.push(...sub.arrayItemObjectBranches);
    }
  }

  return {
    nullable,
    readOnly,
    types: [...new Set(types)],
    constValue: node.const,
    enumValues,
    arrayItem,
    tupleLength,
    tupleItemTypes,
    minItems,
    maxItems,
    objectBranches,
    arrayItemObjectBranches,
  };
}

/**
 * Recursively flattens all object properties (including `allOf`, `$ref`,
 * `oneOf`/`anyOf` object branches, and array-of-object items) into dot/bracket
 * paths. Throws if any `required` key does not match a declared property.
 */
export function flattenJsonSchema(
  schema: JsonSchemaObject,
  file: string,
  schemas: Map<string, JsonSchemaObject>,
  prefix = "",
  out = new Map<string, SchemaFlatField>(),
  inheritedReadOnly = false,
): Map<string, SchemaFlatField> {
  const resolved = resolveSchemaNode(schema, file, schemas);
  const { node: target, file: targetFile } = resolved;
  const isReadOnly = inheritedReadOnly || resolved.readOnly;

  if (target.allOf) {
    for (const branch of target.allOf) {
      flattenJsonSchema(branch, targetFile, schemas, prefix, out, isReadOnly);
    }
  }

  const requiredSet = new Set(target.required ?? []);
  if (target.properties) {
    for (const [
      key,
      propNode,
    ] of Object.entries(target.properties)) {
      const path = prefix ? `${prefix}.${key}` : key;
      const inspected = inspectNodeInternal(
        propNode,
        targetFile,
        schemas,
        isReadOnly,
      );
      const propRequired = requiredSet.has(key);

      const existing = out.get(path);
      if (existing) {
        existing.required = existing.required || propRequired;
        existing.readOnly = existing.readOnly || inspected.readOnly;
        existing.nullable = existing.nullable || inspected.nullable;
        existing.types = [
          ...new Set([
            ...existing.types,
            ...inspected.types,
          ]),
        ];
        if (inspected.constValue !== undefined) {
          existing.constValue = inspected.constValue;
        }
        if (inspected.enumValues !== undefined) {
          existing.enumValues = inspected.enumValues;
        }
        if (inspected.arrayItem !== undefined) {
          existing.arrayItem = inspected.arrayItem;
        }
        if (inspected.tupleLength !== undefined) {
          existing.tupleLength = inspected.tupleLength;
        }
        if (inspected.tupleItemTypes !== undefined) {
          existing.tupleItemTypes = inspected.tupleItemTypes;
        }
        if (inspected.minItems !== undefined) {
          existing.minItems = inspected.minItems;
        }
        if (inspected.maxItems !== undefined) {
          existing.maxItems = inspected.maxItems;
        }
      } else {
        out.set(path, {
          path,
          required: propRequired,
          nullable: inspected.nullable,
          readOnly: inspected.readOnly,
          types: inspected.types,
          constValue: inspected.constValue,
          enumValues: inspected.enumValues,
          arrayItem: inspected.arrayItem,
          tupleLength: inspected.tupleLength,
          tupleItemTypes: inspected.tupleItemTypes,
          minItems: inspected.minItems,
          maxItems: inspected.maxItems,
        });
      }

      for (const objBranch of inspected.objectBranches) {
        flattenJsonSchema(
          objBranch.node,
          objBranch.file,
          schemas,
          path,
          out,
          objBranch.readOnly,
        );
      }
      for (const itemBranch of inspected.arrayItemObjectBranches) {
        flattenJsonSchema(
          itemBranch.node,
          itemBranch.file,
          schemas,
          `${path}[]`,
          out,
          itemBranch.readOnly,
        );
      }
    }
  }

  for (const reqKey of requiredSet) {
    const reqPath = prefix ? `${prefix}.${reqKey}` : reqKey;
    const entry = out.get(reqPath);
    if (!entry) {
      throw new Error(
        `${targetFile}: required property '${reqPath}' is not declared in properties`,
      );
    }
    entry.required = true;
  }

  return out;
}
