/**
 * Declarative verification rules for `schemas/lark/*.schema.json` against the
 * official Feishu Board v1 node specification.
 *
 * Why these rules exist:
 * 1. Upstream Feishu Board v1 types model all 16 whiteboard node types as a
 *    single flat `WhiteboardNode` struct, whereas `schemas/lark/` splits them
 *    into per-type discriminated schemas.
 * 2. Certain Feishu runtime API constraints (such as POST /nodes rejecting
 *    `border_color` on `section`) are not represented in upstream OpenAPI types.
 * 3. Every rule entry below is checked for staleness by
 *    `tests/integration/lark-schema-spec.test.ts` so obsolete exceptions fail
 *    tests instead of rotting.
 */

export const BASE_NODE_FIELDS = [
  "id",
  "type",
  "parent_id",
  "children",
  "x",
  "y",
  "width",
  "height",
  "angle",
  "z_index",
  "locked",
] as const;

/**
 * Per-schema top-level specification fields owned by each modeled node schema
 * file (relative to `schemas/lark/`).
 */
export const MODELED_NODE_SCHEMAS: Record<
  string,
  {
    nodeType: string;
    extraTopLevelFields: readonly string[];
  }
> = {
  "composite_shape.schema.json": {
    nodeType: "composite_shape",
    extraTopLevelFields: [
      "composite_shape",
      "style",
      "text",
    ],
  },
  "text_shape.schema.json": {
    nodeType: "text_shape",
    extraTopLevelFields: [
      "text",
      "style",
    ],
  },
  "section.schema.json": {
    nodeType: "section",
    extraTopLevelFields: [
      "section",
      "style",
    ],
  },
  "connector.schema.json": {
    nodeType: "connector",
    extraTopLevelFields: [
      "connector",
      "style",
    ],
  },
  "sticky_note.schema.json": {
    nodeType: "sticky_note",
    extraTopLevelFields: [
      "sticky_note",
      "style",
      "text",
    ],
  },
  "paint.schema.json": {
    nodeType: "paint",
    extraTopLevelFields: ["paint"],
  },
  "image.schema.json": {
    nodeType: "image",
    extraTopLevelFields: [
      "image",
      "style",
    ],
  },
  "svg.schema.json": {
    nodeType: "svg",
    extraTopLevelFields: [
      "svg",
      "style",
      "text",
    ],
  },
  "group.schema.json": {
    nodeType: "group",
    extraTopLevelFields: [],
  },
};

/**
 * Official Board v1 node `type` values acknowledged in
 * `whiteboard-nodes.schema.json#/$defs/unmodeledNode` but not yet modeled in
 * dedicated schema files.
 */
export const UNMODELED_NODE_TYPES: Record<string, string> = {
  mind_map: "High-level mind map container/node; not yet mapped or modeled.",
  table: "High-level whiteboard table; not yet mapped or modeled.",
  table_uml: "UML class/component table; not yet mapped or modeled.",
  table_er: "ER diagram table; not yet mapped or modeled.",
  life_line: "Sequence diagram lifeline; not yet mapped or modeled.",
  activation: "Sequence diagram activation bar; not yet mapped or modeled.",
  combined_fragment:
    "Sequence diagram combined fragment; not yet mapped or modeled.",
};

/**
 * Top-level `WhiteboardNode` fields belonging exclusively to unmodeled node
 * types (or response-only syntax blocks for PlantUML/Mermaid diagrams).
 */
export const UNMODELED_TOP_LEVEL_FIELDS: Record<string, string> = {
  table: "Payload for unmodeled table / table_uml / table_er nodes.",
  lifeline: "Payload for unmodeled life_line nodes.",
  mind_map_node: "Payload for unmodeled mind_map child nodes.",
  mind_map_root: "Payload for unmodeled mind_map root nodes.",
  mind_map: "Legacy/response-only parent link for unmodeled mind_map nodes.",
  syntax: "Response-only PlantUML/Mermaid syntax block on generated diagrams.",
};

/**
 * Fields that exist in the upstream specification under an included subtree for
 * a modeled schema file, but are intentionally omitted from our JSON Schema due
 * to verified Feishu runtime constraints or node-type semantics.
 *
 * Key format: `<schema-file>:<dot.path>`
 */
export const OMITTED_SPEC_FIELDS: Record<string, string> = {
  "section.schema.json:style.border_color":
    "Feishu POST /nodes rejects border_color on section nodes (API error 2890002: section border color follows fill color).",
  "section.schema.json:style.h_flip":
    "Feishu container sections do not support horizontal flip.",
  "section.schema.json:style.v_flip":
    "Feishu container sections do not support vertical flip.",
};

/**
 * Fields present in `schemas/lark/` that do NOT exist in the upstream spec
 * (for example, undocumented real fields observed in Feishu responses before
 * upstream definitions catch up).
 *
 * Key format: `<schema-file>:<dot.path>`
 */
export const EXTRA_SCHEMA_FIELDS: Record<string, string> = {};

/**
 * Upstream enum values intentionally omitted from a schema enum.
 *
 * Key format: `<schema-file>:<dot.path>:<enum-value>`
 */
export const OMITTED_SPEC_ENUM_VALUES: Record<string, string> = {};

/**
 * Schema enum values intentionally allowed even though absent from upstream.
 *
 * Key format: `<schema-file>:<dot.path>:<enum-value>`
 */
export const EXTRA_SCHEMA_ENUM_VALUES: Record<string, string> = {};

/**
 * Explicit readOnly exceptions against upstream `list` vs `create` diff.
 *
 * Key format: `<schema-file>:<dot.path>`
 */
export const READ_ONLY_EXCEPTIONS: Record<string, string> = {};
