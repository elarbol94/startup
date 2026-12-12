import { boardBranchIds, boardBranchIndex, isBoardCard, isBoardOverview, type BoardPoint } from "./presentation-board";
import { presentationDetails, type PresentationSceneId } from "./presentation-details";
import { presentationCameraBounds, unionBounds } from "./presentation-geometry";
import { isPresentationElementLocked, presentationAncestors } from "./presentation-hierarchy";
import { PRESENTATION_ELEMENT_SIZE, PRESENTATION_STEP_LIMIT, type PresentationBounds, type PresentationElement, type PresentationFrameElement, type PresentationStep } from "./presentation-model";

export const boardLayouts = ["grid", "mindmap", "tree", "process", "timeline", "circular", "kanban"] as const;
export type BoardLayout = typeof boardLayouts[number];
const GAP = 54;

export function boardTargets(elements: PresentationElement[], scene: PresentationSceneId, selection: string[], useAllCards = false) {
  const { sceneOf } = presentationDetails(elements);
  const byId = new Map(elements.map(element => [element.id, element]));
  const ids = new Set(selection.length || !useAllCards ? selection : elements.filter(isBoardCard).map(element => element.id));
  return [...ids].flatMap(id => {
    const element = byId.get(id);
    return element && id !== scene && sceneOf(id) === scene && !isBoardOverview(element)
      && !(element.type === "shape" && element.content.connection)
      && !presentationAncestors(elements, id).some(ancestor => ids.has(ancestor.id))
      ? [element] : [];
  });
}

function containedBy(elements: PresentationElement[], targets: PresentationElement[]) {
  const targetIds = new Set(targets.map(element => element.id));
  const result = new Map(targets.map(element => [element.id, [element]]));
  for (const element of elements) {
    if (targetIds.has(element.id)) continue;
    const container = presentationAncestors(elements, element.id).find(ancestor => targetIds.has(ancestor.id));
    if (container) result.get(container.id)!.push(element);
  }
  return result;
}

const readingOrder = (a: PresentationElement, b: PresentationElement) => a.y - b.y || a.x - b.x;

function hierarchyPositions(
  targets: PresentationElement[], graph: ReturnType<typeof boardBranchIndex>, mode: "mindmap" | "tree", cell: BoardPoint,
) {
  const positions = new Map<string, BoardPoint>();
  const byId = new Map(targets.map(element => [element.id, element]));
  const children = (id: string) => (graph.children.get(id) ?? []).filter(child => byId.has(child))
    .sort((a, b) => readingOrder(byId.get(a)!, byId.get(b)!));
  const roots = targets.filter(element => !byId.has(graph.parents.get(element.id)?.id ?? ""));
  const spans = new Map<string, number>();
  const span = (id: string): number => {
    if (!spans.has(id)) spans.set(id, Math.max(1, children(id).reduce((sum, child) => sum + span(child), 0)));
    return spans.get(id)!;
  };
  const walk = (id: string, depth: number, start: number, side = 1) => {
    const center = start + (span(id) - 1) / 2;
    positions.set(id, mode === "tree" ? { x: center * cell.x, y: depth * cell.y } : { x: depth * side * cell.x, y: center * cell.y });
    let cursor = start;
    for (const child of children(id)) { walk(child, depth + 1, cursor, side); cursor += span(child); }
  };
  if (roots.length === targets.length) {
    const [root, ...others] = targets;
    positions.set(root.id, { x: 0, y: 0 });
    for (const [i, element] of others.entries()) {
      const row = Math.floor(i / (mode === "tree" ? 1 : 2));
      if (mode === "tree") positions.set(element.id, { x: (row - (others.length - 1) / 2) * cell.x, y: cell.y });
      else positions.set(element.id, { x: (i % 2 ? -1 : 1) * cell.x, y: (row - (Math.ceil(others.length / 2) - 1) / 2) * cell.y });
    }
    return positions;
  }
  let cursor = 0;
  for (const root of roots) {
    if (mode === "tree") walk(root.id, 0, cursor);
    else {
      const sides: string[][] = [[], []];
      const totals = [0, 0];
      for (const child of children(root.id)) {
        const side = totals[0] <= totals[1] ? 0 : 1;
        sides[side].push(child);
        totals[side] += span(child);
      }
      const center = cursor + (span(root.id) - 1) / 2;
      positions.set(root.id, { x: 0, y: center * cell.y });
      sides.forEach((side, index) => {
        let start = center - (totals[index] - 1) / 2;
        for (const child of side) { walk(child, 1, start, index === 0 ? 1 : -1); start += span(child); }
      });
    }
    cursor += span(root.id) + 1;
  }
  return positions;
}

function tilePositions(targets: PresentationElement[], mode: Exclude<BoardLayout, "mindmap" | "tree">, cell: BoardPoint) {
  const count = targets.length;
  const columns = Math.ceil(Math.sqrt(count));
  const circleRadius = Math.hypot(cell.x, cell.y) / (2 * Math.sin(Math.PI / count));
  const lanes = Math.min(3, count);
  const cardsPerLane = Math.ceil(count / lanes);
  return new Map(targets.map((target, index) => {
    let point: BoardPoint;
    switch (mode) {
      case "grid": point = { x: index % columns * cell.x, y: Math.floor(index / columns) * cell.y }; break;
      case "process": point = { x: index * cell.x, y: 0 }; break;
      case "timeline": point = { x: index * (cell.x * 0.62), y: (index % 2 ? -1 : 1) * cell.y / 2 }; break;
      case "circular": {
        const angle = -Math.PI / 2 + 2 * Math.PI * index / count;
        point = { x: circleRadius * Math.cos(angle), y: circleRadius * Math.sin(angle) };
        break;
      }
      case "kanban": point = { x: Math.floor(index / cardsPerLane) * (cell.x + GAP), y: index % cardsPerLane * cell.y }; break;
    }
    return [target.id, point];
  }));
}

export function tidyBoard(elements: PresentationElement[], scene: PresentationSceneId, selection: string[], mode: BoardLayout) {
  const initial = boardTargets(elements, scene, selection, true);
  const graph = boardBranchIndex(elements);
  const selected = new Set(initial.flatMap(element => [...boardBranchIds(graph, element.id)]));
  const targets = boardTargets(elements, scene, [...selected]).filter(element => !isPresentationElementLocked(elements, element.id));
  if (targets.length < 2) return elements;
  if (mode === "kanban" || mode === "timeline" || mode === "process") targets.sort((a, b) => a.x - b.x || a.y - b.y);
  else if (mode === "grid" || mode === "circular") targets.sort(readingOrder);
  const members = containedBy(elements, targets);
  const boxes = new Map([...members].map(([id, items]) => [id, unionBounds(items.map(presentationCameraBounds))!]));
  const original = unionBounds([...boxes.values()])!;
  const cell = {
    x: Math.max(...[...boxes.values()].map(box => box.width)) + GAP,
    y: Math.max(...[...boxes.values()].map(box => box.height)) + GAP,
  };
  const local = mode === "mindmap" || mode === "tree" ? hierarchyPositions(targets, graph, mode, cell) : tilePositions(targets, mode, cell);
  const arranged = unionBounds(targets.map(element => {
    const center = local.get(element.id)!, box = boxes.get(element.id)!;
    return { ...box, x: center.x - box.width / 2, y: center.y - box.height / 2 };
  }))!;
  const offset = { x: original.x + original.width / 2 - arranged.x - arranged.width / 2, y: original.y + original.height / 2 - arranged.y - arranged.height / 2 };
  const moves = new Map<string, BoardPoint>();
  for (const target of targets) {
    const center = local.get(target.id)!, box = boxes.get(target.id)!;
    const move = { x: offset.x + center.x - box.x - box.width / 2, y: offset.y + center.y - box.y - box.height / 2 };
    for (const item of members.get(target.id)!) moves.set(item.id, move);
  }
  let changed = false;
  const next = elements.map(element => {
    const move = moves.get(element.id);
    if (!move || Math.abs(move.x) + Math.abs(move.y) < 0.001) return element;
    changed = true;
    return { ...element, x: element.x + move.x, y: element.y + move.y };
  });
  return changed ? next : elements;
}

export type BoardPathResult = { elements: PresentationElement[]; steps: PresentationStep[]; bounds: PresentationBounds };
export function createBoardPath(
  elements: PresentationElement[], steps: PresentationStep[], scene: PresentationSceneId, selection: string[],
  overviewName: string, overviewId: string, stepId: (targetId: string) => string,
): BoardPathResult | "selection" | "size" | "limit" {
  const targets = boardTargets(elements, scene, selection);
  if (!targets.length) return "selection";
  const contents = [...containedBy(elements, targets).values()].flat();
  const bounds = unionBounds(contents.filter(element => !isBoardOverview(element)).map(presentationCameraBounds))!;
  const margin = 52;
  const overviewBounds = { x: bounds.x - margin, y: bounds.y - margin, width: bounds.width + margin * 2, height: bounds.height + margin * 2 };
  if (overviewBounds.width > PRESENTATION_ELEMENT_SIZE.max || overviewBounds.height > PRESENTATION_ELEMENT_SIZE.max
    || !Object.values(overviewBounds).every(Number.isFinite)) return "size";
  const { sceneOf } = presentationDetails(elements);
  const existing = elements.find(element => isBoardOverview(element) && sceneOf(element.id) === scene);
  if ((existing && isPresentationElementLocked(elements, existing.id)) || (scene && isPresentationElementLocked(elements, scene))) return "selection";
  if (!existing && elements.length >= 500) return "limit";
  const overview: PresentationFrameElement = {
    id: existing?.id ?? overviewId, type: "frame", ...overviewBounds, rotation: 0, parentId: scene ?? undefined,
    content: { label: overviewName, shape: "none", color: "", isGroup: true, boardOverview: true },
  };
  const ids = [overview.id, ...targets.map(element => element.id)];
  const active = steps.filter(step => step.boardGenerated && sceneOf(step.elementId) === scene
    && (!step.action || step.action === "camera"));
  const retained = new Map(active.map(step => [step.elementId, step]));
  const generated = ids.map(elementId => retained.get(elementId) ?? { id: stepId(elementId), elementId, boardGenerated: true });
  const unrelated = steps.flatMap(step => {
    if (!active.includes(step)) return [step];
    if (generated.includes(step)) return [];
    return step.notes || step.durationMs ? [{ ...step, boardGenerated: undefined }] : [];
  });
  if (generated.length + unrelated.length > PRESENTATION_STEP_LIMIT) return "limit";
  const index = unrelated.findIndex(step => sceneOf(step.elementId) === scene);
  unrelated.splice(index < 0 ? unrelated.length : index, 0, ...generated);
  return {
    elements: existing ? elements.map(element => element.id === existing.id ? overview : element) : [...elements, overview],
    steps: unrelated,
    bounds: overviewBounds,
  };
}
