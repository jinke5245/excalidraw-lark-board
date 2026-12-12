import { existsSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import ts from "typescript";

export type ExcalidrawSpecKind =
  | "string"
  | "number"
  | "boolean"
  | "object"
  | "array"
  | "tuple"
  | "enum"
  | "any";

export interface ExcalidrawSpecType {
  kinds: readonly ExcalidrawSpecKind[];
  nullable: boolean;
  constValue?: boolean;
  enumValues?: readonly (string | number)[];
  tupleLength?: number;
  tupleItemKinds?: readonly ExcalidrawSpecKind[];
  arrayElement?: ExcalidrawSpecType;
  properties?: Record<string, ExcalidrawSpecProp>;
}

export interface ExcalidrawSpecProp {
  optional: boolean;
  type: ExcalidrawSpecType;
}

export interface ExcalidrawFlatField {
  path: string;
  optional: boolean;
  type: ExcalidrawSpecType;
}

export interface ExcalidrawElementSpec {
  sourcePackage: string;
  sourceVersion: string;
  sceneTypeLiteral: string;
  sceneVersionLiteral: number;
  allElementTypes: readonly string[];
  persistedElementTypes: readonly string[];
  elementsByType: Map<string, Map<string, ExcalidrawFlatField>>;
  binaryFileFields: Map<string, ExcalidrawFlatField>;
  elementsStateFields: Map<string, ExcalidrawFlatField>;
  anyArrowheadValues: readonly string[];
  roundnessValues: readonly number[];
  roughnessValues: readonly number[];
}

function findPackageRoot(resolvedEntry: string): string {
  let dir = dirname(realpathSync(resolvedEntry));
  while (!existsSync(join(dir, "package.json"))) {
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`Could not locate package.json above ${resolvedEntry}`);
    }
    dir = parent;
  }
  return dir;
}

function isBrandedPrimitive(
  type: ts.Type,
  checker: ts.TypeChecker,
): "string" | "number" | undefined {
  if (!type.isIntersection()) {
    return undefined;
  }
  for (const part of type.types) {
    if (part.flags & ts.TypeFlags.StringLike) {
      return "string";
    }
    if (part.flags & ts.TypeFlags.NumberLike) {
      return "number";
    }
    const nested = isBrandedPrimitive(part, checker);
    if (nested) {
      return nested;
    }
  }
  return undefined;
}

function isPlainRecordObject(type: ts.Type, checker: ts.TypeChecker): boolean {
  const stringIndex = checker.getIndexTypeOfType(type, ts.IndexKind.String);
  return stringIndex !== undefined && type.getProperties().length === 0;
}

function describeTsType(
  rawType: ts.Type,
  checker: ts.TypeChecker,
  location: ts.Node,
  depth = 0,
): ExcalidrawSpecType {
  // Guard recursion for deep or self-referential editor types.
  if (depth > 8) {
    return { kinds: ["any"], nullable: false };
  }

  // Handle top-level union (including nullable, optional undefined, boolean, literal unions, FontFamily).
  if (rawType.isUnion()) {
    let nullable = false;
    const nonNullMembers: ts.Type[] = [];
    for (const member of rawType.types) {
      if (member.flags & ts.TypeFlags.Undefined) {
        continue;
      }
      if (member.flags & ts.TypeFlags.Null) {
        nullable = true;
        continue;
      }
      nonNullMembers.push(member);
    }

    if (nonNullMembers.length === 0) {
      return { kinds: [], nullable };
    }

    // Detect pure boolean union (`true | false`).
    if (
      nonNullMembers.length === 2 &&
      nonNullMembers.every((m) =>
        Boolean(m.flags & ts.TypeFlags.BooleanLiteral),
      )
    ) {
      return { kinds: ["boolean"], nullable };
    }

    // Detect pure string or numeric literal enum union.
    const allStringLiterals = nonNullMembers.every((m) => m.isStringLiteral());
    if (allStringLiterals) {
      return {
        kinds: ["enum"],
        nullable,
        enumValues: [
          ...new Set(
            nonNullMembers.map((m) => (m as ts.StringLiteralType).value),
          ),
        ],
      };
    }

    const allNumberLiterals = nonNullMembers.every((m) => m.isNumberLiteral());
    if (allNumberLiterals) {
      return {
        kinds: ["enum"],
        nullable,
        enumValues: [
          ...new Set(
            nonNullMembers.map((m) => (m as ts.NumberLiteralType).value),
          ),
        ],
      };
    }

    // If only one non-null branch remains, delegate and preserve nullability.
    if (nonNullMembers.length === 1 && nonNullMembers[0]) {
      const inner = describeTsType(
        nonNullMembers[0],
        checker,
        location,
        depth + 1,
      );
      return { ...inner, nullable: nullable || inner.nullable };
    }

    // General heterogeneous union (e.g. `FontFamily = number | "${string}:${string}"`).
    const kinds = new Set<ExcalidrawSpecKind>();
    let mergedProps: Record<string, ExcalidrawSpecProp> | undefined;
    let arrayElement: ExcalidrawSpecType | undefined;
    for (const member of nonNullMembers) {
      const desc = describeTsType(member, checker, location, depth + 1);
      for (const k of desc.kinds) {
        kinds.add(k);
      }
      if (desc.nullable) {
        nullable = true;
      }
      if (desc.properties) {
        mergedProps = { ...mergedProps, ...desc.properties };
      }
      if (desc.arrayElement) {
        arrayElement = desc.arrayElement;
      }
    }
    return {
      kinds: [...kinds],
      nullable,
      ...(mergedProps ? { properties: mergedProps } : {}),
      ...(arrayElement ? { arrayElement } : {}),
    };
  }

  if (
    rawType.flags & ts.TypeFlags.Any ||
    rawType.flags & ts.TypeFlags.Unknown
  ) {
    return { kinds: ["any"], nullable: false };
  }
  if (rawType.flags & ts.TypeFlags.Null) {
    return { kinds: [], nullable: true };
  }
  if (rawType.flags & ts.TypeFlags.BooleanLiteral) {
    return {
      kinds: ["boolean"],
      nullable: false,
      constValue: checker.typeToString(rawType) === "true",
    };
  }
  if (rawType.flags & ts.TypeFlags.Boolean) {
    return { kinds: ["boolean"], nullable: false };
  }
  if (rawType.isStringLiteral()) {
    return {
      kinds: ["enum"],
      nullable: false,
      enumValues: [rawType.value],
    };
  }
  if (rawType.isNumberLiteral()) {
    return {
      kinds: ["enum"],
      nullable: false,
      enumValues: [rawType.value],
    };
  }
  if (
    rawType.flags & ts.TypeFlags.String ||
    rawType.flags & ts.TypeFlags.TemplateLiteral ||
    rawType.flags & ts.TypeFlags.StringMapping
  ) {
    return { kinds: ["string"], nullable: false };
  }
  if (rawType.flags & ts.TypeFlags.Number) {
    return { kinds: ["number"], nullable: false };
  }

  // Handle branded primitives like `Radians = number & { _brand: "Radians" }`,
  // `FileId`, `DataURL`, `FractionalIndex`, `UnitlessLineHeight`.
  const branded = isBrandedPrimitive(rawType, checker);
  if (branded) {
    return { kinds: [branded], nullable: false };
  }

  // Handle tuple types (including branded tuples like `LocalPoint = [number, number] & Brand`).
  if (checker.isTupleType(rawType)) {
    const typeArgs = checker.getTypeArguments(rawType as ts.TypeReference);
    const itemKinds = typeArgs.flatMap(
      (arg) => describeTsType(arg, checker, location, depth + 1).kinds,
    );
    return {
      kinds: ["tuple"],
      nullable: false,
      tupleLength: typeArgs.length,
      tupleItemKinds: [...new Set(itemKinds)],
    };
  }
  if (rawType.isIntersection()) {
    const tuplePart = rawType.types.find((part) => checker.isTupleType(part));
    if (tuplePart) {
      return describeTsType(tuplePart, checker, location, depth + 1);
    }
  }

  // Handle array / readonly array types.
  if (checker.isArrayType(rawType)) {
    const typeArgs = checker.getTypeArguments(rawType as ts.TypeReference);
    const elemType = typeArgs[0];
    return {
      kinds: ["array"],
      nullable: false,
      ...(elemType
        ? {
            arrayElement: describeTsType(
              elemType,
              checker,
              location,
              depth + 1,
            ),
          }
        : {}),
    };
  }

  // Handle open Record<string, any> (e.g. `customData?: Record<string, any>`).
  if (isPlainRecordObject(rawType, checker)) {
    return { kinds: ["object"], nullable: false };
  }

  // Handle structured object types.
  const props = rawType.getProperties();
  if (props.length > 0) {
    const properties: Record<string, ExcalidrawSpecProp> = {};
    for (const sym of props) {
      if (sym.name === "_brand" || sym.name === "__brand") {
        continue;
      }
      const propType = checker.getTypeOfSymbolAtLocation(sym, location);
      const optional = Boolean(sym.flags & ts.SymbolFlags.Optional);
      properties[sym.name] = {
        optional,
        type: describeTsType(propType, checker, location, depth + 1),
      };
    }
    return { kinds: ["object"], nullable: false, properties };
  }

  return { kinds: ["object"], nullable: false };
}

function flattenSpecProperties(
  desc: ExcalidrawSpecType,
  prefix = "",
  out = new Map<string, ExcalidrawFlatField>(),
): Map<string, ExcalidrawFlatField> {
  if (desc.properties) {
    for (const [
      key,
      prop,
    ] of Object.entries(desc.properties)) {
      const path = prefix ? `${prefix}.${key}` : key;
      out.set(path, {
        path,
        optional: prop.optional,
        type: prop.type,
      });
      if (prop.type.properties) {
        flattenSpecProperties(prop.type, path, out);
      } else if (prop.type.arrayElement?.properties) {
        flattenSpecProperties(prop.type.arrayElement, `${path}[]`, out);
      }
    }
  }
  return out;
}

function getDeclaration(
  sf: ts.SourceFile,
  name: string,
): ts.TypeAliasDeclaration | ts.InterfaceDeclaration | ts.VariableDeclaration {
  for (const stmt of sf.statements) {
    if (
      (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) &&
      stmt.name.text === name
    ) {
      return stmt;
    }
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === name) {
          return decl;
        }
      }
    }
  }
  throw new Error(`Could not find declaration '${name}' in ${sf.fileName}`);
}

function extractElementTypeLiterals(
  unionType: ts.Type,
  checker: ts.TypeChecker,
  location: ts.Node,
): string[] {
  const members = unionType.isUnion() ? unionType.types : [unionType];
  const names = new Set<string>();
  for (const member of members) {
    const typeSym = member.getProperty("type");
    if (!typeSym) {
      continue;
    }
    const propType = checker.getTypeOfSymbolAtLocation(typeSym, location);
    const parts = propType.isUnion() ? propType.types : [propType];
    for (const part of parts) {
      if (part.isStringLiteral()) {
        names.add(part.value);
      }
    }
  }
  return [...names].sort();
}

function mergeFlatMaps(
  base: Map<string, ExcalidrawFlatField>,
  extra: Map<string, ExcalidrawFlatField>,
): Map<string, ExcalidrawFlatField> {
  const merged = new Map(base);
  for (const [
    path,
    field,
  ] of extra) {
    if (!merged.has(path)) {
      // Only top-level subtype fields (e.g. fixedSegments, startIsSpecial) are optional
      // on the general element type; preserve upstream requiredness on nested fields!
      const isTopLevel = !path.includes(".") && !path.includes("[]");
      merged.set(path, isTopLevel ? { ...field, optional: true } : field);
    }
  }
  return merged;
}

/**
 * Loads official Excalidraw element, binary file, and constant specifications
 * from the installed `@excalidraw/element` and `@excalidraw/common` declaration
 * types using the TypeScript TypeChecker.
 */
export async function loadExcalidrawElementSpec(): Promise<ExcalidrawElementSpec> {
  const sourcePackage = "@excalidraw/element";
  const req = createRequire(import.meta.url);
  const elemRoot = findPackageRoot(req.resolve(sourcePackage));
  const elemPkg = JSON.parse(
    await readFile(join(elemRoot, "package.json"), "utf8"),
  ) as { version: string };
  const elemTypesFile = join(elemRoot, "dist/types/element/src/types.d.ts");

  const commonReq = createRequire(join(elemRoot, "package.json"));
  const commonRoot = findPackageRoot(commonReq.resolve("@excalidraw/common"));
  const commonConstantsFile = join(
    commonRoot,
    "dist/types/common/src/constants.d.ts",
  );

  const program = ts.createProgram(
    [
      elemTypesFile,
      commonConstantsFile,
    ],
    {
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ESNext,
      strictNullChecks: true,
      skipLibCheck: true,
      noEmit: true,
      types: [],
    },
  );
  const checker = program.getTypeChecker();

  const elemSf = program.getSourceFile(elemTypesFile);
  const commonSf = program.getSourceFile(commonConstantsFile);
  if (!elemSf || !commonSf) {
    throw new Error(
      `Failed to load upstream Excalidraw declarations (${elemTypesFile}, ${commonConstantsFile})`,
    );
  }

  const allElemUnion = checker.getTypeAtLocation(
    getDeclaration(elemSf, "ExcalidrawElement"),
  );
  const nonSelUnion = checker.getTypeAtLocation(
    getDeclaration(elemSf, "ExcalidrawNonSelectionElement"),
  );
  const allElementTypes = extractElementTypeLiterals(
    allElemUnion,
    checker,
    elemSf,
  );
  const persistedElementTypes = extractElementTypeLiterals(
    nonSelUnion,
    checker,
    elemSf,
  );

  // Map each persisted element type to its resolved upstream TypeScript properties.
  const members = nonSelUnion.isUnion() ? nonSelUnion.types : [nonSelUnion];
  const elementsByType = new Map<string, Map<string, ExcalidrawFlatField>>();

  for (const member of members) {
    const typeSym = member.getProperty("type");
    if (!typeSym) {
      continue;
    }
    const propType = checker.getTypeOfSymbolAtLocation(typeSym, elemSf);
    if (propType.isStringLiteral()) {
      const typeName = propType.value;
      const desc = describeTsType(member, checker, elemSf);
      elementsByType.set(typeName, flattenSpecProperties(desc));
    }
  }

  // `ExcalidrawElement` includes the shared `ExcalidrawLinearElement` (`"line" | "arrow"`),
  // while the specialized `ExcalidrawLineElement` adds `polygon` and
  // `ExcalidrawElbowArrowElement` adds elbow-specific fields.
  const lineType = checker.getTypeAtLocation(
    getDeclaration(elemSf, "ExcalidrawLineElement"),
  );
  elementsByType.set(
    "line",
    flattenSpecProperties(describeTsType(lineType, checker, elemSf)),
  );

  const arrowBase = elementsByType.get("arrow");
  const elbowArrowType = checker.getTypeAtLocation(
    getDeclaration(elemSf, "ExcalidrawElbowArrowElement"),
  );
  const elbowFlat = flattenSpecProperties(
    describeTsType(elbowArrowType, checker, elemSf),
  );
  if (arrowBase) {
    elementsByType.set("arrow", mergeFlatMaps(arrowBase, elbowFlat));
  }

  // Normalize arrowheads to `AnyArrowhead` (`Arrowhead | ArrowheadLegacy`) so schemas
  // supporting legacy arrowheads stay aligned with upstream's exported union.
  const anyArrowheadType = checker.getTypeAtLocation(
    getDeclaration(elemSf, "AnyArrowhead"),
  );
  const anyArrowheadDesc = describeTsType(anyArrowheadType, checker, elemSf);
  const anyArrowheadValues = (anyArrowheadDesc.enumValues ?? []).map(String);

  for (const linearTypeName of [
    "line",
    "arrow",
  ]) {
    const flat = elementsByType.get(linearTypeName);
    if (!flat) {
      continue;
    }
    for (const arrowKey of [
      "startArrowhead",
      "endArrowhead",
    ]) {
      const existing = flat.get(arrowKey);
      if (existing) {
        flat.set(arrowKey, {
          ...existing,
          type: {
            kinds: ["enum"],
            nullable: existing.type.nullable,
            enumValues: anyArrowheadValues,
          },
        });
      }
    }
  }

  // Extract BinaryFileData and ElementsState (for embeddedFile and appState).
  const binaryFileType = checker.getTypeAtLocation(
    getDeclaration(elemSf, "BinaryFileData"),
  );
  const binaryFileFields = flattenSpecProperties(
    describeTsType(binaryFileType, checker, elemSf),
  );

  const elementsStateType = checker.getTypeAtLocation(
    getDeclaration(elemSf, "ElementsState"),
  );
  const elementsStateFields = flattenSpecProperties(
    describeTsType(elementsStateType, checker, elemSf),
  );

  function readStringLiteralProp(
    objType: ts.Type,
    propName: string,
    sf: ts.SourceFile,
  ): string {
    const sym = objType.getProperty(propName);
    if (!sym) {
      throw new Error(`Missing upstream constant property '${propName}'`);
    }
    const propType = checker.getTypeOfSymbolAtLocation(sym, sf);
    if (!propType.isStringLiteral()) {
      throw new Error(`Expected string literal for '${propName}'`);
    }
    return propType.value;
  }

  function readNumberLiteralProp(
    objType: ts.Type,
    propName: string,
    sf: ts.SourceFile,
  ): number {
    const sym = objType.getProperty(propName);
    if (!sym) {
      throw new Error(`Missing upstream constant property '${propName}'`);
    }
    const propType = checker.getTypeOfSymbolAtLocation(sym, sf);
    if (!propType.isNumberLiteral()) {
      throw new Error(`Expected numeric literal for '${propName}'`);
    }
    return propType.value;
  }

  // Extract constants from @excalidraw/common.
  const exportDataTypes = checker.getTypeAtLocation(
    getDeclaration(commonSf, "EXPORT_DATA_TYPES"),
  );
  const sceneTypeLiteral = readStringLiteralProp(
    exportDataTypes,
    "excalidraw",
    commonSf,
  );

  const versionsType = checker.getTypeAtLocation(
    getDeclaration(commonSf, "VERSIONS"),
  );
  const sceneVersionLiteral = readNumberLiteralProp(
    versionsType,
    "excalidraw",
    commonSf,
  );

  const roundnessObj = checker.getTypeAtLocation(
    getDeclaration(commonSf, "ROUNDNESS"),
  );
  const roundnessValues = roundnessObj
    .getProperties()
    .map((sym) => readNumberLiteralProp(roundnessObj, sym.name, commonSf))
    .sort((a, b) => a - b);

  const roughnessObj = checker.getTypeAtLocation(
    getDeclaration(commonSf, "ROUGHNESS"),
  );
  const roughnessValues = roughnessObj
    .getProperties()
    .map((sym) => readNumberLiteralProp(roughnessObj, sym.name, commonSf))
    .sort((a, b) => a - b);

  return {
    sourcePackage,
    sourceVersion: elemPkg.version,
    sceneTypeLiteral,
    sceneVersionLiteral,
    allElementTypes,
    persistedElementTypes,
    elementsByType,
    binaryFileFields,
    elementsStateFields,
    anyArrowheadValues,
    roundnessValues,
    roughnessValues,
  };
}

/**
 * Loads the project's own `LarkCustomData` TypeScript interface so tests can
 * verify `schemas/excalidraw/common.schema.json#/$defs/larkCustomData` stays
 * strictly synchronized with runtime code.
 */
export function loadLarkCustomDataSpec(
  modelFilePath: string,
): Map<string, ExcalidrawFlatField> {
  const program = ts.createProgram([modelFilePath], {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ESNext,
    strictNullChecks: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  });
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(modelFilePath);
  if (!sf) {
    throw new Error(`Failed to load model file: ${modelFilePath}`);
  }
  const type = checker.getTypeAtLocation(getDeclaration(sf, "LarkCustomData"));
  return flattenSpecProperties(describeTsType(type, checker, sf));
}
