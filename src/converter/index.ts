/**
 * Bidirectional converter between Excalidraw v2 scenes and Feishu Board v1
 * native whiteboard nodes.
 *
 * @module converter
 */

export { convert } from "./to-lark/index.js";
export type { ConversionOptions } from "./to-lark/index.js";
export { convertFromLark } from "./to-excalidraw/index.js";
export type { RasterAsset } from "./shared/media.js";
export type {
  BoardNode,
  ElementType,
  ExcalidrawElement,
  ExcalidrawFile,
  ExcalidrawScene,
  FromLarkOptions,
  ImageLoader,
  LarkCustomData,
  LoadedImage,
} from "./shared/model.js";
