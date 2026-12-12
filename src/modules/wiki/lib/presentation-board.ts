import { layoutConnector } from "./presentation-connectors";
import { presentationDetails, type PresentationSceneId } from "./presentation-details";
import { frameAtPoint, isPresentationElementLocked } from "./presentation-hierarchy";
import { presentationCameraBounds } from "./presentation-geometry";
import type { PresentationBounds, PresentationElement, PresentationShapeElement } from "./presentation-model";

export const boardColors = {
  sun: { fill: "#fff2ae", ink: "#573b05", edge: "#c79629" },
  mint: { fill: "#ccf3df", ink: "#104b37", edge: "#4b9d77" },
  sky: { fill: "#d8efff", ink: "#154769", edge: "#5291bf" },
  rose: { fill: "#ffdeea", ink: "#702744", edge: "#bc6d8d" },
  lilac: { fill: "#ebe0ff", ink: "#4b316f", edge: "#9372bc" },
};
export type BoardColor = keyof typeof boardColors;
export type BoardPoint = { x: number; y: number };
export const STICKY_SIZE = { width: 220, height: 154 };
export const TOPIC_SIZE = { width: 208, height: 86 };
export const BOARD_ELEMENT_LIMIT = 500;

type BoardCard = PresentationShapeElement & { board: { kind: "sticky" | "topic"; collapsed?: boolean } };
export type BoardTopic = BoardCard & { board: { kind: "topic"; collapsed?: boolean } };
export const isBoardCard = (element: PresentationElement | undefined): element is BoardCard =>
  element?.type === "shape" && (element.board?.kind === "sticky" || element.board?.kind === "topic");
export const isBoardTopic = (element: PresentationElement | undefined): element is BoardTopic =>
  element?.type === "shape" && element.board?.kind === "topic";
export const isBoardOverview = (element: PresentationElement) => element.type === "frame" && Boolean(element.content.boardOverview);

export function makeBoardCard(
  id: string, point: BoardPoint, text: string, kind: "sticky" | "topic", color?: BoardColor, parentId?: string,
): BoardCard {
  const size = kind === "sticky" ? STICKY_SIZE : TOPIC_SIZE;
  const palette = boardColors[color ?? (kind === "sticky" ? "sun" : "sky")];
  return {
    id, type: "shape", parentId, board: { kind },
    x: point.x - size.width / 2, y: point.y - size.height / 2, ...size, rotation: 0,
    content: {
      shape: "roundedRect", fill: palette.fill, stroke: palette.edge, strokeWidth: 2, opacity: 1,
      cornerRadius: kind === "sticky" ? 9 : 19, text, fontSize: kind === "sticky" ? 23 : 21,
      color: palette.ink, font: "sans", align: kind === "sticky" ? "left" : "center",
      bold: kind === "topic", body: { anchor: kind === "sticky" ? "top" : "middle", autofit: "shrink", insets: { left: 18, right: 18, top: 16, bottom: 16 } },
    },
  };
}

export function makeBoardLink(id: string, from: PresentationShapeElement, to: PresentationShapeElement): PresentationShapeElement {
  return makeBoardConnector(id, from, to, from.parentId === to.parentId ? from.parentId : undefined, true);
}

export function makeBoardConnector(
  id: string, from: PresentationElement, to: PresentationElement, parentId?: string, branch = false,
): PresentationShapeElement {
  const connector: PresentationShapeElement = {
    id, type: "shape", x: 0, y: 0, width: 20, height: 20, rotation: 0, parentId,
    board: branch ? { kind: "branch" } : undefined,
    content: {
      shape: branch ? "line" : "arrow", fill: "", stroke: "", strokeWidth: branch ? 2 : 3, opacity: branch ? 0.72 : 1,
      route: "curve", endHead: branch ? "none" : "triangle", connection: { fromId: from.id, toId: to.id },
    },
  };
  return layoutConnector(connector, new Map([[from.id, from], [to.id, to]]));
}

export function boardSceneParent(elements: PresentationElement[], sceneId: PresentationSceneId, point?: BoardPoint): string | undefined | null {
  const detail = presentationDetails(elements);
  if (sceneId && (!detail.boxByFrame.has(sceneId) || isPresentationElementLocked(elements, sceneId))) return null;
  if (!point) return sceneId ?? undefined;
  const frame = frameAtPoint(elements.filter(element => detail.sceneOf(element.id) === sceneId), point);
  return frame && !isPresentationElementLocked(elements, frame.id) ? frame.id : sceneId ?? undefined;
}

export function boardPasteLines(raw: string): string[] {
  return raw.split(/\r\n?|\n/u).map(line => line.trim()).filter(Boolean);
}

function overlaps(a: PresentationBounds, b: PresentationBounds, gap: number) {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
    && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}

/** Find room below a proposed placement while keeping the branch in its column. */
export function openBoardPoint(elements: PresentationElement[], point: BoardPoint, size: { width: number; height: number }): BoardPoint {
  const boxes = elements.filter(element => element.type !== "frame" && !(element.type === "shape" && element.content.connection))
    .map(presentationCameraBounds);
  const x = point.x - size.width / 2;
  let y = point.y - size.height / 2;
  for (let pass = 0; pass < boxes.length; pass++) {
    const collisions = boxes.filter(box => overlaps({ ...size, x, y }, box, 34));
    if (!collisions.length) break;
    y = Math.max(...collisions.map(box => box.y + box.height)) + 34;
  }
  return { x: point.x, y: y + size.height / 2 };
}

export function boardBranchIndex(elements: PresentationElement[]) {
  const topics = new Map(elements.filter(isBoardTopic).map(element => [element.id, element]));
  const sceneOf = presentationDetails(elements).sceneOf;
  const children = new Map<string, string[]>();
  const parents = new Map<string, { id: string; link: PresentationShapeElement }>();
  // Concurrent links can temporarily claim the same child. Keep a deterministic, acyclic forest.
  const links = elements.filter((element): element is PresentationShapeElement => element.type === "shape" && element.board?.kind === "branch")
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const link of links) {
    const { fromId, toId } = link.content.connection ?? {};
    if (!fromId || !toId || !topics.has(fromId) || !topics.has(toId) || parents.has(toId)
      || sceneOf(fromId) !== sceneOf(toId) || sceneOf(link.id) !== sceneOf(fromId)) continue;
    let ancestor: string | undefined = fromId;
    while (ancestor && ancestor !== toId) ancestor = parents.get(ancestor)?.id;
    if (ancestor === toId) continue;
    parents.set(toId, { id: fromId, link });
    const siblings = children.get(fromId) ?? [];
    siblings.push(toId);
    children.set(fromId, siblings);
  }
  return { topics, parents, children };
}

export function boardBranchIds(index: ReturnType<typeof boardBranchIndex>, rootId: string): Set<string> {
  const result = new Set([rootId]);
  for (const id of result) for (const child of index.children.get(id) ?? []) result.add(child);
  return result;
}

export function collapsedBoardIds(elements: PresentationElement[]): Set<string> {
  const index = boardBranchIndex(elements);
  const hidden = new Set<string>();
  for (const element of index.topics.values()) {
    if (!element.board.collapsed) continue;
    for (const id of boardBranchIds(index, element.id)) if (id !== element.id) hidden.add(id);
  }
  for (const element of elements) {
    if (element.type !== "shape" || !element.content.connection) continue;
    const { fromId, toId } = element.content.connection;
    if ((fromId && hidden.has(fromId)) || (toId && hidden.has(toId))) hidden.add(element.id);
  }
  return hidden;
}
