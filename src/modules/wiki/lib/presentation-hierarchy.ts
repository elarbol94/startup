// Element ordering, duplication, frame nesting, locking and grouping on the presentation
// canvas. Re-exported by presentation.ts.
import { presentationCameraBounds, unionBounds } from "./presentation-geometry";
import { PRESENTATION_ELEMENT_SIZE, type PresentationElement, type PresentationFrameElement } from "./presentation-model";
import { remapConnection } from "./presentation-connectors";

/**
 * Z-order is the order of the array: the last element of its band paints on top. Frames
 * keep their own band behind everything else (see `elementsToNodes`), so bringing a frame
 * to the front raises it above other frames, not above the content sitting inside it.
 */
export function reorderElement(
  elements: PresentationElement[],
  id: string,
  to: "front" | "back",
): PresentationElement[] {
  const index = elements.findIndex((element) => element.id === id);
  if (index < 0) return elements;
  const rest = elements.filter((element) => element.id !== id);
  return to === "front" ? [...rest, elements[index]] : [elements[index], ...rest];
}

/** Offset so the copy is visibly its own element rather than hiding under the original. */
/** Where Ctrl+D puts a copy: 12 pt right and down, as in PowerPoint. */
export const PRESENTATION_DUPLICATE_OFFSET = 12;

export function duplicateElement(
  elements: PresentationElement[],
  id: string,
  newId: string,
): { elements: PresentationElement[]; element: PresentationElement | null } {
  const source = elements.find((element) => element.id === id);
  if (!source) return { elements, element: null };
  const copy: PresentationElement = {
    ...source,
    id: newId,
    x: source.x + PRESENTATION_DUPLICATE_OFFSET,
    y: source.y + PRESENTATION_DUPLICATE_OFFSET,
    content: { ...source.content },
  } as PresentationElement;
  return { elements: [...elements, copy], element: copy };
}

/** Absolute geometry is retained for backwards compatibility and identical exports. */
export function presentationAncestors(elements: PresentationElement[], id: string): PresentationElement[] {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const result: PresentationElement[] = [];
  const seen = new Set([id]);
  let parent = byId.get(id)?.parentId;
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    const element = byId.get(parent);
    if (!element) break;
    result.push(element); parent = element.parentId;
  }
  return result;
}

export function presentationDescendants(elements: PresentationElement[], ids: Set<string>): Set<string> {
  const result = new Set(ids);
  for (let pass = 0; pass < elements.length; pass++) {
    let added = false;
    for (const element of elements) if (element.parentId && result.has(element.parentId) && !result.has(element.id)) {
      result.add(element.id); added = true;
    }
    if (!added) break;
  }
  return result;
}

export function isPresentationElementLocked(elements: PresentationElement[], id: string): boolean {
  return Boolean(elements.find((element) => element.id === id)?.locked || presentationAncestors(elements, id).some((element) => element.locked));
}

export function presentationGroupBounds(roots: PresentationElement[]) {
  const bounds = unionBounds(roots);
  const { min, max } = PRESENTATION_ELEMENT_SIZE;
  return bounds && Number.isFinite(bounds.width) && Number.isFinite(bounds.height)
    && bounds.width >= min && bounds.height >= min && bounds.width <= max && bounds.height <= max ? bounds : null;
}

export function groupPresentationElements(elements: PresentationElement[], ids: Set<string>, groupId: string): PresentationElement[] {
  const selected = elements.filter((element) => ids.has(element.id) && !isPresentationElementLocked(elements, element.id));
  const roots = selected.filter((element) => !presentationAncestors(elements, element.id).some((parent) => ids.has(parent.id)));
  const bounds = presentationGroupBounds(roots);
  if (!bounds || roots.length < 2 || elements.length >= 500) return elements;
  const ancestors = roots.map((element) => presentationAncestors(elements, element.id));
  const parentId = ancestors[0].find((candidate) => ancestors.every((chain) => chain.includes(candidate)))?.id;
  const rootIds = new Set(roots.map((element) => element.id));
  return [...elements.map((element) => rootIds.has(element.id) ? { ...element, parentId: groupId } : element), {
    id: groupId, type: "frame", ...bounds, rotation: 0, parentId,
    content: { label: "", shape: "none", color: "", isGroup: true },
  }];
}

export function attachContainedPresentationElements(elements: PresentationElement[], frameId: string): PresentationElement[] {
  const frame = elements.find((element) => element.id === frameId);
  if (frame?.type !== "frame" || frame.content.isGroup || isPresentationElementLocked(elements, frameId)) return elements;
  const excluded = new Set([frameId, ...presentationAncestors(elements, frameId).map((ancestor) => ancestor.id)]);
  const contained = elements.filter((element) => !element.parentId && !excluded.has(element.id)
    && !isPresentationElementLocked(elements, element.id)
    && element.x >= frame.x && element.y >= frame.y
    && element.x + element.width <= frame.x + frame.width && element.y + element.height <= frame.y + frame.height);
  if (!contained.length) return elements;
  const ids = new Set(contained.map((element) => element.id));
  return elements.map((element) => ids.has(element.id) ? { ...element, parentId: frameId } : element);
}

export function ungroupPresentationElements(elements: PresentationElement[], id: string): PresentationElement[] {
  const group = elements.find((element) => element.id === id);
  if (group?.type !== "frame" || !group.content.isGroup || isPresentationElementLocked(elements, id)) return elements;
  return elements.filter((element) => element.id !== id).map((element) => element.parentId === id ? { ...element, parentId: group.parentId } : element);
}

/**
 * The offset for the next Ctrl+D. Duplicating the copies a previous duplicate made -- after the
 * author moved them -- repeats that move, PowerPoint's "smart duplicate"; anything else gets
 * the standard nudge.
 */
export function smartDuplicateOffset(
  elements: PresentationElement[],
  rootIds: string[],
  last: { sources: string[]; copies: string[] } | null,
): { x: number; y: number } {
  const fallback = { x: PRESENTATION_DUPLICATE_OFFSET, y: PRESENTATION_DUPLICATE_OFFSET };
  if (!last || last.copies.length !== rootIds.length || !rootIds.every((id, index) => last.copies[index] === id)) return fallback;
  const source = elements.find((element) => element.id === last.sources[0]);
  const copy = elements.find((element) => element.id === last.copies[0]);
  if (!source || !copy) return fallback;
  const offset = { x: copy.x - source.x, y: copy.y - source.y };
  return offset.x || offset.y ? offset : fallback;
}

export function duplicatePresentationTree(
  elements: PresentationElement[],
  ids: Set<string>,
  idMap: Map<string, string>,
  offset = { x: PRESENTATION_DUPLICATE_OFFSET, y: PRESENTATION_DUPLICATE_OFFSET },
): PresentationElement[] {
  const included = presentationDescendants(elements, ids);
  const copies = elements.filter((element) => included.has(element.id)).map((element) => ({
    ...element, id: idMap.get(element.id)!, locked: false,
    parentId: element.parentId ? idMap.get(element.parentId) ?? element.parentId : undefined,
    x: element.x + offset.x, y: element.y + offset.y,
    // A copy stays glued to originals it was not copied with.
    ...(element.type === "shape" && element.content.connection ? { content: { ...element.content, connection: remapConnection(element.content.connection, (id) => idMap.get(id) ?? id, offset) } } : {}),
  } as PresentationElement));
  return elements.length + copies.length <= 500 ? [...elements, ...copies] : elements;
}

const area = (element: PresentationElement) => element.width * element.height;

/**
 * The section frame under a canvas point: the smallest (by area) non-group frame whose
 * axis-aligned bounds contain it. `exclude` drops those ids and everything inside them,
 * `minArea` drops frames that are not larger than what is being dropped.
 */
export function frameAtPoint(
  elements: PresentationElement[],
  point: { x: number; y: number },
  { exclude = [], minArea = 0 }: { exclude?: Iterable<string>; minArea?: number } = {},
): PresentationFrameElement | null {
  const excluded = presentationDescendants(elements, new Set(exclude));
  let best: PresentationFrameElement | null = null;
  for (const element of elements) {
    if (element.type !== "frame" || element.content.isGroup || excluded.has(element.id) || area(element) <= minArea) continue;
    const box = presentationCameraBounds(element);
    if (point.x < box.x || point.x > box.x + box.width || point.y < box.y || point.y > box.y + box.height) continue;
    if (!best || area(element) <= area(best)) best = element;
  }
  return best;
}

/**
 * Frame membership follows where an element is dropped or created: its centre inside a
 * section frame joins that frame, outside of every frame releases it. Only the given
 * roots are considered; group children, locked elements, connectors (which follow their
 * objects) and wiki-linked frames (whose parent is document structure) keep their parent.
 */
export function assignFrameMembership(elements: PresentationElement[], rootIds: Iterable<string>, scope?: {
  candidates: ReadonlySet<string>;
  fallbackParentId?: string;
}): PresentationElement[] {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const frames = scope ? elements.filter((element) => scope.candidates.has(element.id)) : elements;
  const parents = new Map<string, string | undefined>();
  for (const id of new Set(rootIds)) {
    const element = byId.get(id);
    if (!element || isPresentationElementLocked(elements, id) || (element.type === "frame" && element.source)
      || (element.type === "shape" && element.content.connection)) continue;
    const parent = element.parentId ? byId.get(element.parentId) : undefined;
    if (parent?.type === "frame" && parent.content.isGroup) continue;
    const excluded = scope ? presentationDescendants(elements, new Set([id])) : [id];
    const target = frameAtPoint(frames, { x: element.x + element.width / 2, y: element.y + element.height / 2 }, { exclude: excluded, minArea: area(element) });
    const parentId = target?.id ?? scope?.fallbackParentId;
    if (parentId !== element.parentId) parents.set(id, parentId);
  }
  if (!parents.size) return elements;
  return elements.map((element) => {
    if (!parents.has(element.id)) return element;
    const parentId = parents.get(element.id);
    if (parentId) return { ...element, parentId };
    const released = { ...element };
    delete released.parentId;
    return released;
  });
}
