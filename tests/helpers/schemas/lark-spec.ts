import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import ts from "typescript";

export type SpecFieldKind =
  "string" | "number" | "boolean" | "array" | "object" | "enum" | "other";

export interface SpecTypeDesc {
  kind: SpecFieldKind;
  enumValues?: readonly (string | number)[];
  element?: SpecTypeDesc;
  properties?: Record<string, SpecPropertyDesc>;
  rawText?: string;
}

export interface SpecPropertyDesc {
  optional: boolean;
  type: SpecTypeDesc;
}

export interface SpecFlatField {
  path: string;
  optional: boolean;
  type: SpecTypeDesc;
}

export interface LarkBoardNodeSpec {
  sourcePackage: string;
  sourceVersion: string;
  listNode: SpecTypeDesc;
  createNode: SpecTypeDesc;
  listFlat: Map<string, SpecFlatField>;
  createFlat: Map<string, SpecFlatField>;
  createPayloadKeys: readonly string[];
  listDataKeys: readonly string[];
}

function getPropertyName(name: ts.PropertyName, sf: ts.SourceFile): string {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
    return name.text;
  }
  return name.getText(sf);
}

function findProperty(
  typeLiteral: ts.TypeLiteralNode,
  key: string,
  sf: ts.SourceFile,
): ts.PropertySignature {
  for (const member of typeLiteral.members) {
    if (
      ts.isPropertySignature(member) &&
      getPropertyName(member.name, sf) === key
    ) {
      return member;
    }
  }
  throw new Error(`Feishu board spec missing property '${key}'`);
}

function unwrapParens(typeNode: ts.TypeNode): ts.TypeNode {
  let current = typeNode;
  while (ts.isParenthesizedTypeNode(current)) {
    current = current.type;
  }
  return current;
}

function readLiteralValue(node: ts.TypeNode): string | number | undefined {
  const unwrapped = unwrapParens(node);
  if (!ts.isLiteralTypeNode(unwrapped)) return undefined;
  if (ts.isStringLiteral(unwrapped.literal)) {
    return unwrapped.literal.text;
  }
  if (ts.isNumericLiteral(unwrapped.literal)) {
    return Number(unwrapped.literal.text);
  }
  if (
    ts.isPrefixUnaryExpression(unwrapped.literal) &&
    unwrapped.literal.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(unwrapped.literal.operand)
  ) {
    return -Number(unwrapped.literal.operand.text);
  }
  return undefined;
}

function stripUndefined(typeNode: ts.TypeNode): ts.TypeNode | ts.TypeNode[] {
  const unwrapped = unwrapParens(typeNode);
  if (ts.isUnionTypeNode(unwrapped)) {
    const nonUndefined = unwrapped.types.filter(
      (member) => member.kind !== ts.SyntaxKind.UndefinedKeyword,
    );
    if (nonUndefined.length === 1 && nonUndefined[0]) {
      return unwrapParens(nonUndefined[0]);
    }
    return nonUndefined;
  }
  return unwrapped;
}

function asTypeLiteral(
  typeNode: ts.TypeNode | undefined,
  label: string,
): ts.TypeLiteralNode {
  if (!typeNode) {
    throw new Error(`Feishu board spec missing type annotation for ${label}`);
  }
  const stripped = stripUndefined(typeNode);
  if (!Array.isArray(stripped) && ts.isTypeLiteralNode(stripped)) {
    return stripped;
  }
  throw new Error(`Expected type literal for ${label}`);
}

function unwrapArrayElement(
  typeNode: ts.TypeNode,
  sf: ts.SourceFile,
): ts.TypeNode | undefined {
  const stripped = stripUndefined(typeNode);
  if (Array.isArray(stripped)) {
    return undefined;
  }
  const target =
    ts.isTypeOperatorNode(stripped) &&
    stripped.operator === ts.SyntaxKind.ReadonlyKeyword
      ? unwrapParens(stripped.type)
      : stripped;
  if (ts.isArrayTypeNode(target)) {
    return unwrapParens(target.elementType);
  }
  if (
    ts.isTypeReferenceNode(target) &&
    (target.typeName.getText(sf) === "Array" ||
      target.typeName.getText(sf) === "ReadonlyArray") &&
    target.typeArguments?.length === 1 &&
    target.typeArguments[0]
  ) {
    return unwrapParens(target.typeArguments[0]);
  }
  return undefined;
}

function describeTypeNode(
  typeNode: ts.TypeNode,
  sf: ts.SourceFile,
): SpecTypeDesc {
  const stripped = stripUndefined(typeNode);

  if (Array.isArray(stripped)) {
    const literals: (string | number)[] = [];
    let allLiterals = stripped.length > 0;
    for (const member of stripped) {
      const lit = readLiteralValue(member);
      if (lit !== undefined) {
        literals.push(lit);
      } else {
        allLiterals = false;
      }
    }
    if (allLiterals) {
      // Deduplicate upstream quirks such as duplicate `"boundary"` in composite_shape.type.
      return { kind: "enum", enumValues: [...new Set(literals)] };
    }
    return { kind: "other", rawText: typeNode.getText(sf) };
  }

  const singleLiteral = readLiteralValue(stripped);
  if (singleLiteral !== undefined) {
    return { kind: "enum", enumValues: [singleLiteral] };
  }

  const arrayElement = unwrapArrayElement(stripped, sf);
  if (arrayElement) {
    return {
      kind: "array",
      element: describeTypeNode(arrayElement, sf),
    };
  }

  if (ts.isTypeLiteralNode(stripped)) {
    const properties: Record<string, SpecPropertyDesc> = {};
    for (const member of stripped.members) {
      if (ts.isPropertySignature(member) && member.type) {
        const key = getPropertyName(member.name, sf);
        properties[key] = {
          optional: Boolean(member.questionToken),
          type: describeTypeNode(member.type, sf),
        };
      }
    }
    return { kind: "object", properties };
  }

  if (stripped.kind === ts.SyntaxKind.StringKeyword) {
    return { kind: "string" };
  }
  if (stripped.kind === ts.SyntaxKind.NumberKeyword) {
    return { kind: "number" };
  }
  if (stripped.kind === ts.SyntaxKind.BooleanKeyword) {
    return { kind: "boolean" };
  }
  return { kind: "other", rawText: typeNode.getText(sf) };
}

function flattenSpecType(
  desc: SpecTypeDesc,
  prefix = "",
  out = new Map<string, SpecFlatField>(),
): Map<string, SpecFlatField> {
  if (desc.kind === "object" && desc.properties) {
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
      if (prop.type.kind === "object") {
        flattenSpecType(prop.type, path, out);
      } else if (
        prop.type.kind === "array" &&
        prop.type.element?.kind === "object"
      ) {
        flattenSpecType(prop.type.element, `${path}[]`, out);
      }
    }
  }
  return out;
}

/**
 * Extracts the `board: { ... };` property declaration from the upstream SDK
 * declaration file without hardcoding line numbers and without typechecking
 * unrelated API namespaces.
 */
function sliceBoardNamespace(dtsContent: string): string {
  const pattern = /\n([ \t]{4}board:\s*\{)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(dtsContent)) !== null) {
    const start = match.index + 1;
    const openBrace = dtsContent.indexOf("{", start);
    let depth = 0;
    let inString: "'" | '"' | "`" | null = null;
    let inLineComment = false;
    let inBlockComment = false;

    for (let i = openBrace; i < dtsContent.length; i += 1) {
      const ch = dtsContent[i];
      const next = dtsContent[i + 1];

      if (inLineComment) {
        if (ch === "\n") inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          i += 1;
        }
        continue;
      }
      if (inString) {
        if (ch === "\\") {
          i += 1;
        } else if (ch === inString) {
          inString = null;
        }
        continue;
      }

      if (ch === "/" && next === "/") {
        inLineComment = true;
        i += 1;
        continue;
      }
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        i += 1;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        inString = ch;
        continue;
      }
      if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          const end = dtsContent[i + 1] === ";" ? i + 2 : i + 1;
          const slice = dtsContent.slice(start, end);
          if (slice.includes("v1:") && slice.includes("whiteboardNode:")) {
            return slice;
          }
          break;
        }
      }
    }
  }
  throw new Error(
    "Could not locate 'board: { v1: { whiteboardNode: ... } }' namespace in Feishu OpenAPI types",
  );
}

/**
 * Loads official Feishu Board v1 `whiteboardNode.{list,create}` definitions
 * from the installed `@larksuiteoapi/node-sdk` declaration types.
 */
export async function loadLarkBoardNodeSpec(): Promise<LarkBoardNodeSpec> {
  const sourcePackage = "@larksuiteoapi/node-sdk";
  const require = createRequire(import.meta.url);
  const pkgJsonPath = require.resolve(`${sourcePackage}/package.json`);
  const pkgJson = JSON.parse(await readFile(pkgJsonPath, "utf8")) as {
    version: string;
  };
  const dtsPath = join(dirname(pkgJsonPath), "types/index.d.ts");
  const dtsContent = await readFile(dtsPath, "utf8");

  const boardSnippet = sliceBoardNamespace(dtsContent);
  const wrapped = `declare class LarkBoardNamespace {\n${boardSnippet}\n}\n`;
  const sf = ts.createSourceFile(
    "lark-board-v1.d.ts",
    wrapped,
    ts.ScriptTarget.Latest,
    true,
  );

  const cls = sf.statements[0];
  if (!cls || !ts.isClassDeclaration(cls)) {
    throw new Error("Failed to parse wrapped LarkBoardNamespace class");
  }
  const boardMember = cls.members.find(
    (member): member is ts.PropertyDeclaration =>
      ts.isPropertyDeclaration(member) &&
      getPropertyName(member.name, sf) === "board",
  );
  const boardLiteral = asTypeLiteral(boardMember?.type, "board");
  const v1Literal = asTypeLiteral(
    findProperty(boardLiteral, "v1", sf).type,
    "board.v1",
  );
  const wnLiteral = asTypeLiteral(
    findProperty(v1Literal, "whiteboardNode", sf).type,
    "board.v1.whiteboardNode",
  );

  // Extract list response node type: Promise<{ data?: { nodes?: Node[] } }>
  const listProp = findProperty(wnLiteral, "list", sf);
  if (!listProp.type || !ts.isFunctionTypeNode(listProp.type)) {
    throw new Error("Expected function type for whiteboardNode.list");
  }
  const listReturn = listProp.type.type;
  if (!ts.isTypeReferenceNode(listReturn) || !listReturn.typeArguments?.[0]) {
    throw new Error(
      "Expected Promise<...> return type for whiteboardNode.list",
    );
  }
  const listRespLiteral = asTypeLiteral(
    listReturn.typeArguments[0],
    "list response",
  );
  const listDataLiteral = asTypeLiteral(
    findProperty(listRespLiteral, "data", sf).type,
    "list response.data",
  );
  const listNodesType = findProperty(listDataLiteral, "nodes", sf).type;
  if (!listNodesType) {
    throw new Error("Missing type on list response.data.nodes");
  }
  const listNodeType = unwrapArrayElement(listNodesType, sf);
  if (!listNodeType) {
    throw new Error("Expected array type on list response.data.nodes");
  }

  // Extract create request node type: (payload?: { data?: { nodes?: Array<Node>; overwrite?: boolean } }) => ...
  const createProp = findProperty(wnLiteral, "create", sf);
  if (!createProp.type || !ts.isFunctionTypeNode(createProp.type)) {
    throw new Error("Expected function type for whiteboardNode.create");
  }
  const createPayloadLiteral = asTypeLiteral(
    createProp.type.parameters[0]?.type,
    "create payload",
  );
  const createDataLiteral = asTypeLiteral(
    findProperty(createPayloadLiteral, "data", sf).type,
    "create payload.data",
  );
  const createNodesType = findProperty(createDataLiteral, "nodes", sf).type;
  if (!createNodesType) {
    throw new Error("Missing type on create payload.data.nodes");
  }
  const createNodeType = unwrapArrayElement(createNodesType, sf);
  if (!createNodeType) {
    throw new Error("Expected array type on create payload.data.nodes");
  }

  const listNode = describeTypeNode(listNodeType, sf);
  const createNode = describeTypeNode(createNodeType, sf);

  const listDataDesc = describeTypeNode(listDataLiteral, sf);
  const createDataDesc = describeTypeNode(createDataLiteral, sf);

  return {
    sourcePackage,
    sourceVersion: pkgJson.version,
    listNode,
    createNode,
    listFlat: flattenSpecType(listNode),
    createFlat: flattenSpecType(createNode),
    createPayloadKeys: Object.keys(createDataDesc.properties ?? {}).sort(),
    listDataKeys: Object.keys(listDataDesc.properties ?? {}).sort(),
  };
}
