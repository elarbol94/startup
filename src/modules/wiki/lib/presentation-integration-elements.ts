import { createId } from "@paralleldrive/cuid2";
import { presentationDescendants, presentationGroupBounds, type PresentationElement } from "./presentation";
import type { AccountingSource } from "./presentation-integration-model";

export type WorkDraft = { title: string; description: string };
export type WorkSelection = { task: WorkDraft | null; project: { title: string; tasks: WorkDraft[] } | null };

function titleAndDescription(text: string): WorkDraft | null {
  const [first, ...rest] = text.trim().split(/\r?\n/);
  const title = first.trim();
  if (!title) return null;
  return { title: title.slice(0, 300), description: rest.join("\n").trim().slice(0, 5000) };
}

function draftOf(element: PresentationElement) {
  if (element.type === "text" || element.type === "shape") return titleAndDescription(element.content.text ?? "");
  return null;
}

export function presentationWorkSelection(elements: PresentationElement[], selectedIds: string[]): WorkSelection {
  const selected = new Set(selectedIds);
  const first = elements.find((element) => selected.has(element.id));
  const group = selected.size === 1 && first?.type === "frame" && first.content.isGroup ? first : null;
  const task = first && selected.size === 1 ? draftOf(first) : null;
  if (!group && selected.size < 2) return { task, project: null };
  const involved = presentationDescendants(elements, selected);
  const tasks = elements.filter((element) => involved.has(element.id))
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .flatMap((element) => {
      const draft = draftOf(element);
      return draft ? [draft] : [];
    });
  return { task, project: tasks.length ? { title: group?.content.label ?? "", tasks } : null };
}

export function integrationPosition(
  elements: PresentationElement[], selectedIds: string[],
  viewportCenter: () => { x: number; y: number }, sceneId: string | null, width: number, height: number,
) {
  const selected = elements.filter((element) => selectedIds.includes(element.id));
  const bounds = presentationGroupBounds(selected);
  const { x, y } = viewportCenter();
  return {
    id: createId(),
    x: bounds ? bounds.x : x - width / 2,
    y: bounds ? bounds.y + bounds.height + 16 : y - height / 2,
    width, height, rotation: 0, parentId: sceneId ?? undefined,
  };
}

export function integrationLinkElement(geometry: ReturnType<typeof integrationPosition>, label: string, href: string): PresentationElement {
  return {
    ...geometry, type: "text",
    content: {
      text: label, fontSize: 24, bold: true, color: "#4f46e5", align: "left",
      runs: [{ text: label, href, underline: true }],
    },
  };
}

export function integrationAccountingChart(geometry: ReturnType<typeof integrationPosition>, title: string, source: AccountingSource): Extract<PresentationElement, { type: "chart" }> {
  return { ...geometry, type: "chart", content: { title, kind: "bar", data: [{ label: "", value: 0 }], accounting: source } };
}
