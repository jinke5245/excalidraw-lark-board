/**
 * Declarative verification rules for `schemas/excalidraw/*.schema.json` against
 * upstream `@excalidraw/element` + `@excalidraw/common` types.
 *
 * Why these rules exist:
 * 1. Upstream `ExcalidrawElement` includes transient editor-only types (such as
 *    `selection`) that are never serialized into `.excalidraw` scene files.
 * 2. Real persisted `.excalidraw` v2 files created by earlier Excalidraw 0.18.x
 *    releases still contain legacy fields (`lastCommittedPoint`,
 *    `binding.focus`, `binding.gap`, `gridSize: null`) that newer `@excalidraw/element`
 *    types have dropped.
 * 3. `lark-excalidraw` adds a strict `customData.lark` namespace inside the
 *    open `customData` bag for lossless Feishu round-trips.
 * 4. Every rule entry below is checked for staleness by
 *    `tests/integration/excalidraw-schema-spec.test.ts`.
 */

/**
 * Upstream `ExcalidrawElement` types excluded from persisted `.excalidraw`
 * scene schemas.
 */
export const TRANSIENT_ELEMENT_TYPES: Record<string, string> = {
  selection:
    "Transient marquee selection box; excluded by ExcalidrawNonSelectionElement and never persisted in .excalidraw files.",
};

/**
 * Fields present in `schemas/excalidraw/` that do NOT exist in current
 * `@excalidraw/element` types (legacy Excalidraw v2 compatibility fields or
 * `lark-excalidraw` private `customData.lark` fields).
 *
 * Key format: `<schema-file>:<dot.path>` (or `*:<dot.path>` for shared base paths)
 */
export const EXTRA_SCHEMA_FIELDS: Record<string, string> = {
  "line.schema.json:lastCommittedPoint":
    "Legacy Excalidraw 0.18.x linear element field still present in persisted .excalidraw files.",
  "arrow.schema.json:lastCommittedPoint":
    "Legacy Excalidraw 0.18.x linear element field still present in persisted .excalidraw files and repository fixtures.",
  "freedraw.schema.json:lastCommittedPoint":
    "Legacy Excalidraw 0.18.x freedraw field still present in persisted .excalidraw files.",
  "line.schema.json:startBinding.focus":
    "Legacy Excalidraw 0.18.x PointBinding field kept for backward compatibility with older .excalidraw files.",
  "line.schema.json:startBinding.gap":
    "Legacy Excalidraw 0.18.x PointBinding field kept for backward compatibility with older .excalidraw files.",
  "line.schema.json:endBinding.focus":
    "Legacy Excalidraw 0.18.x PointBinding field kept for backward compatibility with older .excalidraw files.",
  "line.schema.json:endBinding.gap":
    "Legacy Excalidraw 0.18.x PointBinding field kept for backward compatibility with older .excalidraw files.",
  "arrow.schema.json:startBinding.focus":
    "Legacy Excalidraw 0.18.x PointBinding field kept for backward compatibility with older .excalidraw files.",
  "arrow.schema.json:startBinding.gap":
    "Legacy Excalidraw 0.18.x PointBinding field kept for backward compatibility with older .excalidraw files.",
  "arrow.schema.json:endBinding.focus":
    "Legacy Excalidraw 0.18.x PointBinding field kept for backward compatibility with older .excalidraw files.",
  "arrow.schema.json:endBinding.gap":
    "Legacy Excalidraw 0.18.x PointBinding field kept for backward compatibility with older .excalidraw files.",
  "*:customData.lark":
    "Project-specific round-trip metadata namespace stored inside Excalidraw's open customData record.",
};

/**
 * Upstream fields intentionally omitted from a specific Excalidraw element
 * schema.
 *
 * Key format: `<schema-file>:<dot.path>`
 */
export const OMITTED_SPEC_FIELDS: Record<string, string> = {
  "iframe.schema.json:customData.generationData":
    "AI Magic Frame generation state is internal editor metadata; baseElement.customData already permits arbitrary non-lark keys.",
};

/**
 * Schema fields that intentionally allow `null` even though current upstream
 * runtime types mark them non-nullable (for persisted v2 backward compatibility).
 *
 * Key format: `<schema-file>:<dot.path>`
 */
export const EXTRA_NULLABLE_FIELDS: Record<string, string> = {
  "line.schema.json:startBinding.fixedPoint":
    "Legacy Excalidraw 0.18.x scenes serialize fixedPoint as null on unbound/legacy bindings.",
  "line.schema.json:endBinding.fixedPoint":
    "Legacy Excalidraw 0.18.x scenes serialize fixedPoint as null on unbound/legacy bindings.",
  "arrow.schema.json:startBinding.fixedPoint":
    "Legacy Excalidraw 0.18.x scenes serialize fixedPoint as null on unbound/legacy bindings.",
  "arrow.schema.json:endBinding.fixedPoint":
    "Legacy Excalidraw 0.18.x scenes serialize fixedPoint as null on unbound/legacy bindings.",
  "common.schema.json:appState.gridSize":
    "Persisted .excalidraw scenes serialize gridSize as null when grid mode is disabled (NullableGridSize).",
};

/**
 * Nested object properties that are required in upstream runtime types, but
 * intentionally left optional in JSON Schema for persisted v2 backward
 * compatibility.
 *
 * Key format: `<schema-file>:<dot.path>`
 */
export const NESTED_REQUIRED_EXCEPTIONS: Record<string, string> = {
  "line.schema.json:startBinding.fixedPoint":
    "Legacy Excalidraw 0.18.x PointBinding omits fixedPoint.",
  "line.schema.json:startBinding.mode":
    "Legacy Excalidraw 0.18.x PointBinding omits mode.",
  "line.schema.json:endBinding.fixedPoint":
    "Legacy Excalidraw 0.18.x PointBinding omits fixedPoint.",
  "line.schema.json:endBinding.mode":
    "Legacy Excalidraw 0.18.x PointBinding omits mode.",
  "arrow.schema.json:startBinding.fixedPoint":
    "Legacy Excalidraw 0.18.x PointBinding omits fixedPoint.",
  "arrow.schema.json:startBinding.mode":
    "Legacy Excalidraw 0.18.x PointBinding omits mode.",
  "arrow.schema.json:endBinding.fixedPoint":
    "Legacy Excalidraw 0.18.x PointBinding omits fixedPoint.",
  "arrow.schema.json:endBinding.mode":
    "Legacy Excalidraw 0.18.x PointBinding omits mode.",
  "common.schema.json:embeddedFile.id":
    "Minimal hand-authored or fixture scene files may omit redundant id when keyed by files[fileId].",
  "common.schema.json:embeddedFile.mimeType":
    "Minimal fixture scene files may derive MIME type from dataURL prefix.",
  "common.schema.json:embeddedFile.created":
    "Minimal fixture scene files may omit creation timestamp.",
};

/**
 * `appState` keys modeled in `common.schema.json#/$defs/appState` that live on
 * the full editor `AppState` (`@excalidraw/excalidraw`) rather than on
 * `@excalidraw/element`'s `ElementsState` subset.
 */
export const APP_STATE_EDITOR_ONLY_FIELDS: Record<string, string> = {
  gridStep:
    "Persisted by Excalidraw's cleanAppStateForExport (defined on editor AppState, not ElementsState).",
};

/**
 * Upstream enum fields intentionally widened to plain strings in JSON Schema
 * so arbitrary valid MIME types or forward-compatible values are accepted.
 *
 * Key format: `<schema-file>:<dot.path>`
 */
export const WIDENED_ENUM_FIELDS: Record<string, string> = {
  "common.schema.json:embeddedFile.mimeType":
    "Accepts any nonempty MIME type string (including future image/* formats) rather than restricting to the 10-value upstream union.",
};
