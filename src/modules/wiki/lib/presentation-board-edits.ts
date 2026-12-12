import {
  BOARD_ELEMENT_LIMIT, STICKY_SIZE, TOPIC_SIZE, boardBranchIds, boardBranchIndex, boardColors, boardSceneParent,
  isBoardCard, isBoardOverview, makeBoardCard, makeBoardConnector, openBoardPoint, type BoardColor, type BoardPoint,
} from "./presentation-board";
import { presentationDetails, presentationSceneElements, type PresentationSceneId } from "./presentation-details";
import { presentationCameraBounds } from "./presentation-geometry";
import { isPresentationElementLocked } from "./presentation-hierarchy";
import type { PresentationElement, PresentationShapeElement } from "./presentation-model";

export function insertBoardCards(
  elements: PresentationElement[], scene: PresentationSceneId, cards: { id: string; text: string }[], point: BoardPoint,
  color: BoardColor,
) {
  if (!cards.length || elements.length + cards.length > BOARD_ELEMENT_LIMIT || boardSceneParent(elements, scene) === null) return elements;
  const columns = Math.ceil(Math.sqrt(cards.length));
  const gap = 38;
  const rows = Math.ceil(cards.length / columns);
  const added = cards.map(({ id, text }, index) => {
    const center = {
      x: point.x + (index % columns - (columns - 1) / 2) * (STICKY_SIZE.width + gap),
      y: point.y + (Math.floor(index / columns) - (rows - 1) / 2) * (STICKY_SIZE.height + gap),
    };
    return makeBoardCard(id, center, text, "sticky", color, boardSceneParent(elements, scene, center) ?? undefined);
  });
  return [...elements, ...added];
}

function setCollapsed(element: PresentationElement, id: string, value: boolean): PresentationElement {
  if (element.id !== id || element.type !== "shape" || element.board?.kind !== "topic"
    || Boolean(element.board.collapsed) === value) return element;
  return { ...element, board: { ...element.board, collapsed: value || undefined } };
}

export function collapseBoardBranch(elements: PresentationElement[], scene: PresentationSceneId, id: string) {
  const { topics, children } = boardBranchIndex(elements);
  const topic = topics.get(id);
  if (!topic || !children.get(id)?.length || presentationDetails(elements).sceneOf(id) !== scene
    || isPresentationElementLocked(elements, id)) return elements;
  return elements.map(element => setCollapsed(element, id, !topic.board.collapsed));
}

export function insertBoardTopic(
  elements: PresentationElement[], scene: PresentationSceneId, topic: { id: string; text: string; linkId: string },
  point: BoardPoint, reference?: { id: string; mode: "child" | "sibling" },
): PresentationElement[] {
  const sceneParent = boardSceneParent(elements, scene, point);
  if (sceneParent === null) return elements;
  const sceneElements = presentationSceneElements(elements, scene);
  const graph = boardBranchIndex(elements);
  const referenceNode = reference && graph.topics.get(reference.id);
  if (reference && (!referenceNode || !sceneElements.includes(referenceNode)
    || isPresentationElementLocked(elements, reference.id))) return elements;
  const previous = referenceNode && graph.topics.get(graph.parents.get(referenceNode.id)?.id ?? "");
  const parent = reference?.mode === "child" ? referenceNode : previous;
  if (elements.length + (parent ? 2 : 1) > BOARD_ELEMENT_LIMIT
    || (parent && isPresentationElementLocked(elements, parent.id))) return elements;
  const branch = referenceNode && presentationCameraBounds(referenceNode);
  const parentBounds = parent && presentationCameraBounds(parent);
  const onLeft = branch && previous && branch.x + branch.width / 2 < previous.x + previous.width / 2;
  const center = referenceNode && branch ? {
    x: parentBounds ? onLeft ? parentBounds.x - 106 - TOPIC_SIZE.width / 2 : parentBounds.x + parentBounds.width + 106 + TOPIC_SIZE.width / 2 : branch.x + branch.width / 2,
    y: reference?.mode === "sibling" ? branch.y + branch.height + 40 + TOPIC_SIZE.height / 2 : branch.y + branch.height / 2,
  } : point;
  const element = makeBoardCard(topic.id, openBoardPoint(sceneElements, center, TOPIC_SIZE), topic.text, "topic", undefined,
    referenceNode ? referenceNode.parentId : sceneParent);
  if (!parent) return [...elements, element];
  const link = makeBoardConnector(topic.linkId, parent, element, scene ?? undefined, true);
  return [...elements.map(item => setCollapsed(item, parent.id, false)), link, element];
}

/** Compute shared ancestry and locking once when building the reparenting menu. */
export function boardParentFilter(elements: PresentationElement[], scene: PresentationSceneId, fromId: string,
  graph = boardBranchIndex(elements),
) {
  const { sceneOf } = presentationDetails(elements);
  const existing = graph.parents.get(fromId);
  const branch = boardBranchIds(graph, fromId);
  if (!graph.topics.has(fromId) || sceneOf(fromId) !== scene || boardSceneParent(elements, scene) === null
    || (existing && isPresentationElementLocked(elements, existing.link.id))
    || [...branch].some(id => isPresentationElementLocked(elements, id))) return () => false;
  return (toId: string) => graph.topics.has(toId) && sceneOf(toId) === scene && !branch.has(toId)
    && existing?.id !== toId && !isPresentationElementLocked(elements, toId);
}

export function canMoveBoardBranch(elements: PresentationElement[], scene: PresentationSceneId, fromId: string, toId: string,
  graph = boardBranchIndex(elements),
) {
  return boardParentFilter(elements, scene, fromId, graph)(toId);
}

export function connectBoardElements(
  elements: PresentationElement[], scene: PresentationSceneId, fromId: string, toId: string, id: string, moveBranch = false,
) {
  const sceneElements = presentationSceneElements(elements, scene);
  const from = sceneElements.find(element => element.id === fromId);
  const to = sceneElements.find(element => element.id === toId);
  const allowed = (element: PresentationElement) => !isBoardOverview(element)
    && !isPresentationElementLocked(elements, element.id) && !(element.type === "shape" && element.content.connection);
  if (!from || !to || fromId === toId || boardSceneParent(elements, scene) === null
    || !allowed(from) || !allowed(to)) return elements;
  const graph = boardBranchIndex(elements);
  const bothTopics = graph.topics.has(fromId) && graph.topics.has(toId);
  const existing = graph.parents.get(toId);
  const canAttach = bothTopics && canMoveBoardBranch(elements, scene, toId, fromId, graph);
  if (moveBranch && !canAttach) return elements;
  const branch = canAttach && (!existing || moveBranch);
  if ((!branch || !existing) && elements.length >= BOARD_ELEMENT_LIMIT) return elements;
  const duplicate = sceneElements.some(element => element.type === "shape"
    && element.content.connection?.fromId === fromId && element.content.connection.toId === toId);
  if (duplicate) return elements;
  if (!branch) return [...elements, makeBoardConnector(id, from, to, scene ?? undefined)];
  const members = moveBranch ? boardBranchIds(graph, toId) : new Set<string>();
  const point = openBoardPoint(sceneElements.filter(item => !members.has(item.id)),
    { x: from.x + from.width + 106 + to.width / 2, y: from.y + from.height / 2 }, to);
  const dx = point.x - to.x - to.width / 2, dy = point.y - to.y - to.height / 2;
  const next = elements.map(element => {
    if (existing?.link.id === element.id && element.type === "shape") {
      return { ...element, content: { ...element.content, connection: { fromId, toId } } };
    }
    if (members.has(element.id)) return { ...element, x: element.x + dx, y: element.y + dy };
    return setCollapsed(element, fromId, false);
  });
  return existing ? next : [...next, makeBoardConnector(id, from, next.find(element => element.id === toId)!, scene ?? undefined, true)];
}

export function recolorBoardCards(elements: PresentationElement[], scene: PresentationSceneId, ids: string[], color: BoardColor) {
  const palette = boardColors[color];
  const { sceneOf } = presentationDetails(elements);
  return elements.map(element => {
    if (!isBoardCard(element) || !ids.includes(element.id) || sceneOf(element.id) !== scene || isPresentationElementLocked(elements, element.id)
      || (element.content.fill === palette.fill && element.content.color === palette.ink && element.content.stroke === palette.edge)) return element;
    const updated: PresentationShapeElement = {
      ...element, content: { ...element.content, fill: palette.fill, color: palette.ink, stroke: palette.edge, fillStyle: undefined },
    };
    return updated;
  });
}
