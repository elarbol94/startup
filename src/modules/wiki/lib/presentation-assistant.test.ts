import { describe, expect, it } from "vitest";
import { initialPresentationCanvasState, presentationCanvasReducer } from "./presentation-canvas-state";
import { presentationDetails } from "./presentation-details";
import { boardBranchIds, boardBranchIndex } from "./presentation-board";
import { presentationElementsSchema, presentationStepsSchema, type PresentationFrameElement, type PresentationTextElement } from "./presentation-model";
import { prepareAssistantEdit } from "./presentation-assistant-edit";
import { generateLocalAssistantDraft } from "./presentation-assistant-local";
import { assistantModes, assistantRequestSchema, validateAssistantDraft, type AssistantMode } from "./presentation-assistant-model";
import { collectAssistantSources, scopeAssistantGroups } from "./presentation-assistant-sources";

const frame: PresentationFrameElement = { id: "frame", type: "frame", x: 0, y: 0, width: 960, height: 540, rotation: 0, content: { label: "Public plans", shape: "rect", color: "" } };
const detail: PresentationFrameElement = { ...frame, id: "detail", y: 100_000, content: { ...frame.content, label: "Detail page" } };
const text = (id: string, value: string, parentId: string, x: number): PresentationTextElement => ({
  id, type: "text", parentId, x, y: parentId === "detail" ? 100_100 : 180, width: 260, height: 100, rotation: 0,
  content: { text: value, fontSize: 24, bold: false, color: "", align: "left" },
});
const first = { ...text("a", "Expand accessibility in the mobile form", "frame", 80), detailId: "detail" };
const second = text("b", "Test accessibility with customers", "frame", 420);
const privateItem = text("secret", "Confidential from the detail page", "detail", 80);
const elements = [frame, detail, first, second, privateItem];
const steps = [{ id: "stop", elementId: "frame", notes: "Already written" }];
const center = { x: 10, y: 10 };
const selection = [first.id, second.id];

const sourceFor = (mode: AssistantMode, prompt = "", sceneId: string | null = null) => collectAssistantSources(elements, steps, {
  sceneId, selection, mode, locale: "en", prompt,
});

describe("presentation assistant", () => {
  it.each(assistantModes)("produces a valid offline %s draft", (mode) => {
    const prompt = mode === "mindmap" ? "Museum exhibition: Visitors; Budget; Installations" : "";
    const { request } = sourceFor(mode, prompt);
    expect(assistantRequestSchema.safeParse(request).success).toBe(true);
    const draft = generateLocalAssistantDraft(request);
    expect(validateAssistantDraft(request, draft)).toEqual(draft);
    expect(draft.sections.length).toBeGreaterThan(0);
  });

  it("scopes the outgoing text to the selection and stops, excluding detail text and existing notes", () => {
    const { request } = sourceFor("notes");
    expect(request.sources).toEqual([{ key: "s1", text: `Public plans\n${first.content.text}\n${second.content.text}` }]);
    expect(JSON.stringify(request)).not.toContain(privateItem.content.text);
    expect(JSON.stringify(request)).not.toContain(steps[0].notes);
    expect(sourceFor("summary").request.sources.map(({ text }) => text)).toEqual([first.content.text, second.content.text]);
    expect(collectAssistantSources(elements, steps, { sceneId: null, mode: "pitch", locale: "en", prompt: "", selection: [] }).entries.map(({ id }) => id)).toEqual([frame.id, first.id, second.id]);
  });

  it("validates provider drafts before looking up local identities", () => {
    const { request } = sourceFor("group");
    const invalid = { title: "Groups", sections: [{ title: "Group 1", lines: [], keys: ["s1", "s9"], notes: "" }] };
    expect(validateAssistantDraft(request, invalid)).toBeNull();
    expect(validateAssistantDraft(request, { ...invalid, sections: [{ ...invalid.sections[0], keys: ["s1", "s1"] }] })).toBeNull();
  });

  it("groups related objects without moving them and rejects an edit from a stale preview", () => {
    const source = sourceFor("group");
    const initial = initialPresentationCanvasState(elements, steps);
    const draft = scopeAssistantGroups(generateLocalAssistantDraft(source.request), source);
    const result = prepareAssistantEdit(initial, source, draft, center);
    if ("error" in result) throw new Error(result.error);
    const grouped = presentationCanvasReducer(initial, result.action);
    const group = grouped.elements.at(-1);
    expect(group?.type === "frame" && group.content.label).toBe("Accessibility");
    expect(group?.parentId).toBe(frame.id);
    expect(grouped.elements.find(({ id }) => id === first.id)).toMatchObject({ x: first.x, y: first.y, parentId: group?.id });
    expect(presentationCanvasReducer(grouped, { type: "undo" }).elements).toEqual(elements);

    const remote = initialPresentationCanvasState(elements.map((element) => element.id === first.id ? { ...first, content: { ...first.content, text: "Remote change" } } : element), steps);
    expect(presentationCanvasReducer(remote, result.action)).toBe(remote);
    expect(prepareAssistantEdit(remote, source, draft, center)).toEqual({ error: "changed" });
  });

  it("creates editable frames, children and real path stops in the current detail scene in one undo step", () => {
    const source = sourceFor("outline", "Museum exhibition", detail.id);
    const initial = initialPresentationCanvasState(elements, steps);
    const draft = generateLocalAssistantDraft(source.request);
    const result = prepareAssistantEdit(initial, source, draft, center);
    if ("error" in result) throw new Error(result.error);
    const added = presentationCanvasReducer(initial, result.action);
    expect(added.steps).toHaveLength(4);
    const addedElements = added.elements.filter(({ id }) => !elements.some((before) => before.id === id));
    expect(addedElements).toHaveLength(9);
    expect(presentationElementsSchema.safeParse(added.elements).success).toBe(true);
    expect(presentationStepsSchema.safeParse(added.steps).success).toBe(true);
    expect(added.steps.slice(1).map(({ elementId }) => presentationDetails(added.elements).sceneOf(elementId))).toEqual([detail.id, detail.id, detail.id]);
    expect(added.elements.find(({ id }) => id === detail.id)?.height).toBeGreaterThan(detail.height);
    expect(presentationCanvasReducer(added, { type: "undo" })).toMatchObject({ elements, steps });
  });

  it("appends speaker notes to concurrent edits and keeps playback unchanged", () => {
    const source = sourceFor("notes");
    const draft = generateLocalAssistantDraft(source.request);
    const result = prepareAssistantEdit({ elements, steps }, source, draft, center);
    if ("error" in result) throw new Error(result.error);
    const currentSteps = [{ ...steps[0], notes: "Another editor's note", durationMs: 1000 }];
    const initial = initialPresentationCanvasState(elements, currentSteps);
    const updated = presentationCanvasReducer(initial, result.action);
    expect(updated.elements).toBe(elements);
    expect(updated.steps).toEqual([{ ...currentSteps[0], notes: `Another editor's note\n\n${draft.sections[0].notes}` }]);
    expect(presentationCanvasReducer(updated, { type: "undo" }).steps).toEqual(currentSteps);
  });

  it("creates mind map cards and glued branch connectors without adding playback stops", () => {
    const source = sourceFor("mindmap", "Museum exhibition: Visitors; Budget; Installations", detail.id);
    const draft = generateLocalAssistantDraft(source.request);
    const initial = initialPresentationCanvasState(elements, steps);
    const result = prepareAssistantEdit(initial, source, draft, center);
    if ("error" in result) throw new Error(result.error);
    const added = presentationCanvasReducer(initial, result.action);
    const created = added.elements.slice(elements.length);
    expect(created).toHaveLength(7);
    const root = created.find((element) => element.type === "shape" && element.board?.kind === "topic" && element.content.text === "Museum exhibition");
    expect(root).toBeDefined();
    expect(created.filter((element) => element.type === "shape" && element.content.connection?.fromId === root?.id)).toHaveLength(3);
    expect(boardBranchIds(boardBranchIndex(added.elements), root!.id).size).toBe(4);
    expect(created.every(({ parentId }) => parentId === detail.id)).toBe(true);
    expect(added.steps).toBe(steps);
  });
});
