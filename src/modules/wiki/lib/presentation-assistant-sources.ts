import { presentationDetails, presentationElementCaption, presentationSceneElements, presentationSceneSteps, type PresentationSceneId } from "./presentation-details";
import { isPresentationElementLocked, presentationAncestors, presentationDescendants } from "./presentation-hierarchy";
import type { PresentationElement, PresentationStep } from "./presentation-model";
import { ASSISTANT_SOURCE_LIMIT, ASSISTANT_SOURCE_TEXT_LIMIT, type AssistantDraft, type AssistantRequest } from "./presentation-assistant-model";

export type AssistantScope = Pick<AssistantRequest, "mode" | "locale" | "prompt"> & {
  sceneId: PresentationSceneId;
  selection: string[];
};
type Source = { id: string; text: string; parentId?: string };
export type AssistantSources = ReturnType<typeof collectAssistantSources>;

function cleanText(element: PresentationElement) {
  const text = element.type === "text" || element.type === "shape" ? element.content.text ?? "" : presentationElementCaption(element);
  return text.replace(/\r\n?/g, "\n").trim();
}

function noteSources(elements: PresentationElement[], scene: PresentationElement[], steps: PresentationStep[], scope: AssistantScope, selected: Set<string>) {
  const byId = new Map(scene.map((element) => [element.id, element]));
  const targets = new Set([...selected].flatMap((id) => [id, ...presentationAncestors(elements, id).map((ancestor) => ancestor.id)]));
  return presentationSceneSteps(elements, steps, scope.sceneId).flatMap((step): Source[] => {
    if (step.action && step.action !== "camera" || scope.selection.length && !targets.has(step.elementId)) return [];
    if (isPresentationElementLocked(elements, step.elementId)) return [];
    const target = byId.get(step.elementId);
    if (!target) return [];
    const children = target.type === "frame" ? presentationDescendants(scene, new Set([target.id])) : new Set([target.id]);
    const text = scene.filter((element) => children.has(element.id)).map(cleanText).filter(Boolean).join("\n");
    return text ? [{ id: step.id, text }] : [];
  });
}

export function collectAssistantSources(elements: PresentationElement[], steps: PresentationStep[], scope: AssistantScope) {
  const scene = presentationSceneElements(elements, scope.sceneId);
  const selection = new Set(scope.selection.filter((id) => scene.some((element) => element.id === id)));
  const selected = presentationDescendants(scene, selection);
  const sources = scope.mode === "notes" ? noteSources(elements, scene, steps, scope, selected)
    : scene.flatMap((element): Source[] => {
      if (scope.mode === "mindmap") return [];
      if (scope.mode === "group") {
        if (!selected.has(element.id) || (element.type !== "text" && element.type !== "shape") || isPresentationElementLocked(elements, element.id)) return [];
      } else if (scope.selection.length || scope.mode === "summary") {
        if (!selected.has(element.id)) return [];
      }
      const text = cleanText(element);
      return text ? [{ id: element.id, text, parentId: element.parentId }] : [];
    });
  const entries = sources.slice(0, ASSISTANT_SOURCE_LIMIT).map((source, i) => ({
    ...source, key: `s${i + 1}`, text: source.text.slice(0, ASSISTANT_SOURCE_TEXT_LIMIT).trimEnd(),
  }));
  const { mode, locale, prompt } = scope;
  const request: AssistantRequest = { mode, locale, prompt: prompt.trim(), sources: entries.map(({ key, text }) => ({ key, text })) };
  const limited = sources.length > entries.length || sources.slice(0, entries.length).some(({ text }) => text.length > ASSISTANT_SOURCE_TEXT_LIMIT);
  return { scope, request, entries, limited };
}

export function assistantScopeAvailable(elements: PresentationElement[], sceneId: PresentationSceneId) {
  return !sceneId || presentationDetails(elements).boxByFrame.has(sceneId) && !isPresentationElementLocked(elements, sceneId);
}

/** A related pair must have a common immediate container to keep frame membership intact. */
export function scopeAssistantGroups(draft: AssistantDraft, source: AssistantSources): AssistantDraft {
  const byKey = new Map(source.entries.map((entry) => [entry.key, entry]));
  const sections = draft.sections.flatMap((section) => {
    const byParent = new Map<string | undefined, string[]>();
    for (const key of section.keys) {
      const entry = byKey.get(key);
      if (!entry) continue;
      const keys = byParent.get(entry.parentId) ?? [];
      keys.push(key);
      byParent.set(entry.parentId, keys);
    }
    return [...byParent.values()].filter((keys) => keys.length > 1).map((keys) => ({ ...section, keys }));
  });
  return { ...draft, sections };
}
