import { defaultPresentationSettings, presentationSnapshotSchema, type PresentationSnapshot } from "./presentation";

// Only explicitly selected objects cross the boundary. Flatten hierarchy and remove links,
// notes, private page references, editor preferences and any dynamic financial data.
export function selectionSnapshot(source: PresentationSnapshot, ids: string[], title: string) {
  const selected = new Set(ids);
  const elements = source.elements.filter(item => selected.has(item.id)).map(element => {
    const copy = structuredClone(element);
    delete copy.source;
    delete copy.parentId;
    delete copy.detailId;
    if (copy.type === "shape") {
      delete copy.content.connection;
      delete copy.board;
    }
    if (copy.type === "text" || copy.type === "shape") {
      for (const run of copy.content.runs ?? []) delete run.href;
    }
    return copy;
  });
  if (!elements.length || elements.length !== ids.length || elements.some(e => e.type === "chart" && e.content.accounting)) return null;
  const steps = source.steps.filter(s => selected.has(s.elementId)).map(s => ({ id:s.id, elementId:s.elementId, action:s.action }));
  const result = presentationSnapshotSchema.safeParse({ title, background: source.background, elements, steps, settings: defaultPresentationSettings });
  return result.success ? result.data : null;
}
