import { createId } from "@paralleldrive/cuid2";
import { presentationSceneElements } from "./presentation-details";
import { PRESENTATION_FRAME_SIZE } from "./presentation-frames";
import { presentationCameraBounds, unionBounds } from "./presentation-geometry";
import { groupPresentationElements } from "./presentation-hierarchy";
import { presentationValuesEqual } from "./presentation-merge";
import { PRESENTATION_ELEMENT_SIZE, PRESENTATION_STEP_LIMIT, type PresentationBounds, type PresentationElement, type PresentationFrameElement, type PresentationStep, type PresentationTextElement } from "./presentation-model";
import type { PresentationCanvasAction, PresentationSnapshot } from "./presentation-canvas-state";
import { wikiSectionElements } from "./presentation-wiki-import";
import { makeBoardCard, makeBoardLink } from "./presentation-board";
import type { AssistantDraft, AssistantSection } from "./presentation-assistant-model";
import { assistantScopeAvailable, collectAssistantSources, type AssistantSources } from "./presentation-assistant-sources";

type Point = { x: number; y: number };
type CanvasRows = Pick<PresentationSnapshot, "elements" | "steps">;
type Change = CanvasRows & { focus: PresentationElement[] };
type EditResult = { error: "changed" | "limit" | "locked" } | { action: PresentationCanvasAction; selectedIds: string[]; bounds: PresentationBounds | null };
const elementLimit = 500;
const space = 80;

function originFor(elements: PresentationElement[], scene: PresentationElement | undefined, center: Point, width: number, height: number) {
  const bounds = unionBounds(elements.filter((element) => element.id !== scene?.id).map(presentationCameraBounds));
  if (scene) return { x: scene.x + space, y: (bounds ? Math.max(scene.y, bounds.y + bounds.height) : scene.y) + space };
  if (bounds) return { x: bounds.x + bounds.width + space * 2, y: bounds.y };
  return { x: center.x - width / 2, y: center.y - height / 2 };
}

function draftFrames(draft: AssistantDraft, elements: PresentationElement[], scene: PresentationElement | undefined, center: Point, id: () => string) {
  const { width, height } = PRESENTATION_FRAME_SIZE;
  const origin = originFor(elements, scene, center, width, height);
  const frames: PresentationFrameElement[] = [];
  const steps: PresentationStep[] = [];
  const children: PresentationElement[] = [];
  draft.sections.forEach(({ title, lines, notes }, index) => {
    const offset = index * ((scene ? height : width) + space);
    const frame: PresentationFrameElement = {
      id: id(), type: "frame", parentId: scene?.id, rotation: 0, width, height,
      x: origin.x + (scene ? 0 : offset), y: origin.y + (scene ? offset : 0),
      content: { label: title, shape: "rect", color: "" },
    };
    frames.push(frame);
    steps.push({ id: id(), elementId: frame.id, notes: notes || undefined });
    children.push(...wikiSectionElements({ id: frame.id, level: 1, title, lines }, frame, id).map((element, index) =>
      element.type === "text" && index === 0 ? { ...element, content: { ...element.content, autoFit: { minFontSize: 20, maxFontSize: 44 } } } : element));
  });
  return { added: [...frames, ...children], steps, focus: frames.slice(0, 1) };
}

function draftMindmap(draft: AssistantDraft, elements: PresentationElement[], scene: PresentationElement | undefined, center: Point, id: () => string) {
  const row = 202, width = 940, height = draft.sections.length * row;
  const origin = originFor(elements, scene, center, width, height);
  const topic = makeBoardCard(id(), { x: origin.x + 150, y: origin.y + height / 2 }, draft.title, "topic", "lilac", scene?.id);
  const root = { ...topic, x: topic.x - 35, y: topic.y - 20, width: topic.width + 70, height: topic.height + 40 };
  const branches = draft.sections.map((section, index) => {
    const card = makeBoardCard(id(), { x: origin.x + 720, y: origin.y + index * row + row / 2 },
      [section.title, ...section.lines.map((line) => `• ${line}`)].join("\n"), "topic", "sky", scene?.id);
    return { ...card, x: card.x - 74, y: card.y - 42, width: card.width + 148, height: 170 };
  });
  const links = branches.map((branch) => ({ ...makeBoardLink(id(), root, branch), parentId: scene?.id }));
  return { added: [...links, root, ...branches], steps: [], focus: [root, ...branches] };
}

function textBox(id: string, point: Point, text: string, height: number, title: boolean, parentId?: string): PresentationTextElement {
  return { id, type: "text", parentId, ...point, width: 850, height, rotation: 0,
    content: { text, fontSize: title ? 34 : 24, bold: title, color: "", align: "left", padding: 8 } };
}

function draftText(draft: AssistantDraft, elements: PresentationElement[], scene: PresentationElement | undefined, center: Point, id: () => string) {
  const { x, y } = originFor(elements, scene, center, 850, 400);
  const added = [textBox(id(), { x, y }, draft.title, 80, true, scene?.id)];
  let top = y + 88;
  for (const section of draft.sections) {
    const text = `${section.title}\n${section.lines.map((line) => `• ${line}`).join("\n")}`;
    const rows = text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 53)), 0);
    const height = rows * 34 + 26;
    added.push(textBox(id(), { x, y: top }, text, height, false, scene?.id));
    top += height + 12;
  }
  return { added, steps: [], focus: added };
}

function groupRows(rows: CanvasRows, source: AssistantSources, draft: AssistantDraft, id: () => string): Change | null {
  const byKey = new Map(source.entries.map((entry) => [entry.key, entry.id]));
  const groups: PresentationElement[] = [];
  let next = rows.elements;
  for (const section of draft.sections) {
    const groupId = id();
    const selected = new Set(section.keys.map((key) => byKey.get(key)!).filter(Boolean));
    const grouped = groupPresentationElements(next, selected, groupId);
    if (grouped === next) return null;
    const group = grouped.at(-1);
    if (group?.type !== "frame") return null;
    const labeled = { ...group, content: { ...group.content, label: section.title } };
    groups.push(labeled);
    next = [...grouped.slice(0, -1), labeled];
  }
  return { elements: next, steps: rows.steps, focus: groups };
}

function appendNotes(rows: CanvasRows, source: AssistantSources, sections: AssistantSection[]): Change | null {
  const lookup = new Map(source.entries.map((entry) => [entry.key, entry.id]));
  const notes = new Map(sections.map((section) => [lookup.get(section.keys[0]), section.notes]));
  let changed = false;
  const steps = rows.steps.map((step) => {
    const addition = notes.get(step.id);
    if (!addition || step.notes === addition || step.notes?.endsWith(`\n\n${addition}`)) return step;
    changed = true;
    return { ...step, notes: step.notes?.trim() ? `${step.notes}\n\n${addition}` : addition };
  });
  if (steps.some((step) => (step.notes?.length ?? 0) > 5000)) return null;
  return { elements: rows.elements, steps: changed ? steps : rows.steps, focus: [] };
}

function appendContent(rows: CanvasRows, source: AssistantSources, draft: AssistantDraft, center: Point, id: () => string): Change | null {
  const { mode, sceneId } = source.scope;
  const sceneElements = presentationSceneElements(rows.elements, sceneId);
  const scene = sceneElements.find((element) => element.id === sceneId);
  const { added, steps, focus } = mode === "outline" ? draftFrames(draft, sceneElements, scene, center, id)
    : mode === "mindmap" ? draftMindmap(draft, sceneElements, scene, center, id) : draftText(draft, sceneElements, scene, center, id);
  if (rows.elements.length + added.length > elementLimit || rows.steps.length + steps.length > PRESENTATION_STEP_LIMIT) return null;
  let next = rows.elements;
  if (scene) {
    const bounds = unionBounds(added.map(presentationCameraBounds))!;
    const width = Math.max(scene.width, bounds.x + bounds.width + space - scene.x);
    const height = Math.max(scene.height, bounds.y + bounds.height + space - scene.y);
    if (width > PRESENTATION_ELEMENT_SIZE.max || height > PRESENTATION_ELEMENT_SIZE.max) return null;
    if (width !== scene.width || height !== scene.height) next = next.map((element) => element.id === scene.id ? { ...element, width, height } : element);
  }
  return { elements: [...next, ...added], steps: steps.length ? [...rows.steps, ...steps] : rows.steps, focus };
}

export function prepareAssistantEdit(rows: CanvasRows, source: AssistantSources, draft: AssistantDraft, center: Point): EditResult {
  const ids = Array.from({ length: 32 }, () => createId());
  const mode = source.scope.mode;
  const resolve = (current: CanvasRows) => {
    if (!assistantScopeAvailable(current.elements, source.scope.sceneId)) return { error: "locked" } as const;
    const checked = collectAssistantSources(current.elements, current.steps, source.scope);
    if (!presentationValuesEqual(source.entries, checked.entries)) return { error: "changed" } as const;
    let index = 0;
    const id = () => ids[index++];
    return (mode === "notes" ? appendNotes(current, source, draft.sections)
      : mode === "group" ? groupRows(current, source, draft, id)
        : appendContent(current, source, draft, center, id)) ?? { error: "limit" } as const;
  };
  const change = resolve(rows);
  if ("error" in change) return change;
  const addedSteps = change.steps.filter((step) => !rows.steps.some(({ id }) => id === step.id));
  const action: PresentationCanvasAction = {
    type: "edit", at: Date.now(), separate: true,
    elements: mode === "notes" ? undefined : (elements, steps) => {
      const checked = resolve({ elements, steps });
      return "error" in checked ? elements : checked.elements;
    },
    steps: (steps, elements) => {
      if (mode === "notes") {
        const checked = resolve({ elements, steps });
        return "error" in checked ? steps : checked.steps;
      }
      if (addedSteps.length && addedSteps.every(({ elementId }) => elements.some(({ id }) => id === elementId))) return [...steps, ...addedSteps];
      return steps;
    },
  };
  return { action, selectedIds: change.focus.map(({ id }) => id), bounds: unionBounds(change.focus.map(presentationCameraBounds)) };
}
