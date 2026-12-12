import { toLocalTransform } from "../shared/geometry.js";
import { describe, readLarkCustomData } from "../shared/model.js";
import type { BaseNode, BoardNode, SupportedElement } from "../shared/model.js";
import { geometry, sectionStyleFromElement } from "./elements.js";

export type SectionEntry = {
  sourceId: string;
  element: SupportedElement;
  canvas: BaseNode;
  node: BoardNode;
  cardGroupId?: string;
};

/** Returns card section metadata when a rectangle carries valid `customData.lark.section`. */
export function sectionCardMeta(
  element: SupportedElement,
): { groupId: string; title?: string } | undefined {
  if (element.type !== "rectangle") return undefined;
  const lark = readLarkCustomData(element);
  if (!lark?.section) return undefined;
  const { groupId, title } = lark.section;
  if (!Array.isArray(element.groupIds) || !element.groupIds.includes(groupId)) {
    return undefined;
  }
  return {
    groupId,
    ...(title !== undefined ? { title } : {}),
  };
}

function readElementStringText(element: SupportedElement): string | undefined {
  if (typeof element.text === "string") return element.text;
  if (typeof element.originalText === "string") return element.originalText;
  return undefined;
}

export type SectionIndex = {
  sections: Map<string, SectionEntry>;
  consumedIds: Set<string>;
  findParentSection: (element: SupportedElement) => SectionEntry | undefined;
  emitSections: (nodes: BoardNode[], warnings: string[]) => void;
};

/**
 * Indexes Excalidraw `frame` elements and `customData.lark.section` cards,
 * pairs backdrops and card titles, disambiguates nested frame/card parents,
 * and emits sections in topological parent-before-child order.
 */
export function indexSections(ordered: SupportedElement[]): SectionIndex {
  const sections = new Map<string, SectionEntry>();
  const groupSections = new Map<string, SectionEntry>();
  const consumedIds = new Set<string>();
  const frameBackdrops = new Map<string, SupportedElement>();
  const cardTitleCandidates = new Map<string, SupportedElement[]>();

  for (const element of ordered) {
    const lark = readLarkCustomData(element);
    if (!lark) continue;
    if (
      element.type === "rectangle" &&
      lark.sectionBackdrop === true &&
      typeof element.frameId === "string" &&
      !frameBackdrops.has(element.frameId)
    ) {
      frameBackdrops.set(element.frameId, element);
    }
    if (element.type === "text" && lark.sectionTitleFor) {
      const list = cardTitleCandidates.get(lark.sectionTitleFor) ?? [];
      list.push(element);
      cardTitleCandidates.set(lark.sectionTitleFor, list);
    }
  }

  for (const [
    offset,
    element,
  ] of ordered.entries()) {
    const index = offset + 1;
    if (element.type === "frame") {
      const title =
        element.name === undefined || element.name === null
          ? "分区"
          : element.name;
      if (typeof title !== "string") {
        throw new TypeError(
          `${element.id}: frame name must be a string or null`,
        );
      }
      const backdrop = frameBackdrops.get(element.id);
      if (backdrop) consumedIds.add(backdrop.id);
      const style = backdrop
        ? sectionStyleFromElement(backdrop, { includeBorder: false })
        : undefined;
      const canvas: BaseNode = {
        id: `t1:${index}`,
        z_index: index,
        ...geometry(element),
      };
      const node: BoardNode = {
        ...canvas,
        ...(element.locked === true ? { locked: true } : {}),
        type: "section",
        section: { title },
        ...(style ? { style } : {}),
      };
      sections.set(element.id, { sourceId: element.id, element, canvas, node });
      continue;
    }

    const cardMeta = sectionCardMeta(element);
    if (cardMeta) {
      // Only match a title text element belonging to the same card group so
      // duplicated cards in Excalidraw cannot hijack the original card's title.
      const candidates = cardTitleCandidates.get(element.id) ?? [];
      const titleEl = candidates.find(
        (candidate) =>
          Array.isArray(candidate.groupIds) &&
          candidate.groupIds.includes(cardMeta.groupId),
      );
      if (titleEl) consumedIds.add(titleEl.id);
      const liveTitle =
        (titleEl ? readElementStringText(titleEl) : undefined) ??
        cardMeta.title ??
        "";
      const style = sectionStyleFromElement(element, { includeBorder: true });
      const canvas: BaseNode = {
        id: `t1:${index}`,
        z_index: index,
        ...geometry(element),
      };
      const node: BoardNode = {
        ...canvas,
        ...(element.locked === true ? { locked: true } : {}),
        type: "section",
        section: { title: liveTitle },
        ...(style ? { style } : {}),
      };
      const entry: SectionEntry = {
        sourceId: element.id,
        element,
        canvas,
        node,
        cardGroupId: cardMeta.groupId,
      };
      sections.set(element.id, entry);
      if (!groupSections.has(cardMeta.groupId)) {
        groupSections.set(cardMeta.groupId, entry);
      }
    }
  }

  function directParentCandidates(element: SupportedElement): {
    byFrame?: SectionEntry;
    byGroup?: SectionEntry;
  } {
    let byFrame: SectionEntry | undefined;
    if (typeof element.frameId === "string" && element.frameId !== element.id) {
      byFrame = sections.get(element.frameId);
    }
    let byGroup: SectionEntry | undefined;
    if (Array.isArray(element.groupIds)) {
      for (const groupId of element.groupIds as unknown[]) {
        if (typeof groupId !== "string") continue;
        const candidate = groupSections.get(groupId);
        if (candidate && candidate.sourceId !== element.id) {
          byGroup = candidate;
          break;
        }
      }
    }
    return {
      ...(byFrame ? { byFrame } : {}),
      ...(byGroup ? { byGroup } : {}),
    };
  }

  function isSectionAncestor(
    ancestorId: string,
    descendant: SectionEntry,
  ): boolean {
    const visited = new Set<string>([descendant.sourceId]);
    const queue: SectionEntry[] = [descendant];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const { byFrame, byGroup } = directParentCandidates(current.element);
      for (const parent of [
        byFrame,
        byGroup,
      ]) {
        if (!parent) continue;
        if (parent.sourceId === ancestorId) return true;
        if (!visited.has(parent.sourceId)) {
          visited.add(parent.sourceId);
          queue.push(parent);
        }
      }
    }
    return false;
  }

  function findParentSection(
    element: SupportedElement,
  ): SectionEntry | undefined {
    const { byFrame, byGroup } = directParentCandidates(element);
    if (!byFrame) return byGroup;
    if (!byGroup) return byFrame;
    if (byFrame.sourceId === byGroup.sourceId) return byFrame;
    // When both a frame and a styled card match, pick the deeper container.
    if (isSectionAncestor(byFrame.sourceId, byGroup)) return byGroup;
    if (isSectionAncestor(byGroup.sourceId, byFrame)) return byFrame;
    return byFrame;
  }

  function emitSections(nodes: BoardNode[], warnings: string[]): void {
    const sectionParents = new Map<string, SectionEntry | undefined>();
    for (const entry of sections.values()) {
      const candidate = findParentSection(entry.element);
      if (!candidate) {
        sectionParents.set(entry.sourceId, undefined);
        continue;
      }
      const seenChain = new Set<string>([entry.sourceId]);
      let cursor: SectionEntry | undefined = candidate;
      let cyclic = false;
      while (cursor) {
        if (seenChain.has(cursor.sourceId)) {
          cyclic = true;
          break;
        }
        seenChain.add(cursor.sourceId);
        cursor = findParentSection(cursor.element);
      }
      if (cyclic) {
        warnings.push(
          `${entry.sourceId}: cyclic section parent ${describe(candidate.sourceId)}; placed on canvas`,
        );
        sectionParents.set(entry.sourceId, undefined);
      } else {
        sectionParents.set(entry.sourceId, candidate);
      }
    }

    const emitted = new Set<string>();
    function emit(entry: SectionEntry) {
      if (emitted.has(entry.sourceId)) return;
      const parent = sectionParents.get(entry.sourceId);
      if (parent) emit(parent);
      emitted.add(entry.sourceId);
      if (parent) {
        const local = toLocalTransform(entry.canvas, parent.canvas);
        nodes.push({
          ...entry.node,
          parent_id: parent.node.id,
          x: local.x,
          y: local.y,
          angle: local.angle,
        });
      } else {
        nodes.push(entry.node);
      }
    }

    for (const entry of sections.values()) {
      emit(entry);
    }
  }

  return {
    sections,
    consumedIds,
    findParentSection,
    emitSections,
  };
}
