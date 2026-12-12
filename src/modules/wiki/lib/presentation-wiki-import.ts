// Filling a detail page from a wiki document: a page's outline (headings with the lines under
// them) and the slide elements one section turns into. Pure, so the server reads outlines and
// the editor lays them out with the same types.
import type { TiptapNode } from "./tiptap";
import { presentationCameraBounds } from "./presentation-geometry";
import { PRESENTATION_ELEMENT_SIZE, type PresentationElement } from "./presentation-model";

/** One heading of a wiki document and the text up to the next heading of any level. */
export type WikiOutlineSection = { id: string; title: string; level: number; lines: string[] };

export const WIKI_OUTLINE_MAX_SECTIONS = 300;
export const WIKI_OUTLINE_MAX_LINES = 40;
const LINE_LIMIT = 400;

/** Collects lines into sections; text before the first heading forms an untitled section. */
export function outlineBuilder() {
  const sections: WikiOutlineSection[] = [];
  return {
    heading(title: string, level: number) {
      const clean = title.replace(/\s+/g, " ").trim();
      if (clean && sections.length < WIKI_OUTLINE_MAX_SECTIONS) sections.push({ id: `s${sections.length}`, title: clean.slice(0, 200), level, lines: [] });
    },
    line(text: string) {
      const clean = text.replace(/\s+/g, " ").trim();
      if (!clean) return;
      if (!sections.length) sections.push({ id: "s0", title: "", level: 0, lines: [] });
      const lines = sections.at(-1)!.lines;
      if (lines.length < WIKI_OUTLINE_MAX_LINES) lines.push(clean.slice(0, LINE_LIMIT));
    },
    done: () => sections.filter((section) => section.title || section.lines.length),
  };
}

const inlineText = (node: TiptapNode): string => node.text ?? (node.type === "hardBreak" ? " " : (node.content ?? []).map(inlineText).join(""));

/** The outline of a (legacy) Tiptap page. */
export function tiptapOutline(doc: TiptapNode): WikiOutlineSection[] {
  const outline = outlineBuilder();
  const walk = (node: TiptapNode) => {
    for (const child of node.content ?? []) {
      if (child.type === "heading") outline.heading(inlineText(child), Number(child.attrs?.level) || 1);
      else if (child.type === "paragraph") outline.line(inlineText(child));
      else walk(child);
    }
  };
  walk(doc);
  return outline.done();
}

/**
 * A section as slide content inside `frame`: its heading as the title and its lines as a
 * bulleted text box below. The text boxes join the frame like anything placed in it.
 */
export function wikiSectionElements(section: WikiOutlineSection, frame: PresentationElement, createId: () => string, existing: PresentationElement[] = []): PresentationElement[] {
  // Size each block independently of any height added by earlier imports.
  const blockHeight = Math.min(frame.height, Math.round(frame.width * 9 / 16));
  const margin = Math.min(Math.floor((frame.width - PRESENTATION_ELEMENT_SIZE.min) / 2), Math.round(frame.width * 0.06));
  const bottom = existing.reduce((edge, element) => {
    if (element.id === frame.id) return edge;
    const bounds = presentationCameraBounds(element);
    return Math.max(edge, bounds.y + bounds.height);
  }, frame.y);
  const start = bottom + Math.max(margin, 8);
  const width = frame.width - margin * 2;
  const titleHeight = Math.max(PRESENTATION_ELEMENT_SIZE.min, Math.round(blockHeight * 0.16));
  const elements: PresentationElement[] = [];
  if (section.title) elements.push({ id: createId(), type: "text", parentId: frame.id, x: frame.x + margin, y: start, width, height: titleHeight, rotation: 0,
    content: { text: section.title, fontSize: 44, bold: true, color: "", align: "left" } });
  const body = section.lines.join("\n");
  if (body) {
    const top = start + (section.title ? titleHeight + margin / 2 : 0);
    elements.push({ id: createId(), type: "text", parentId: frame.id, x: frame.x + margin, y: top, width, height: Math.max(40, start + blockHeight - 2 * margin - top), rotation: 0,
      content: { text: body.slice(0, 5000), fontSize: 24, bold: false, color: "", align: "left", list: section.lines.length > 1 ? "bullet" : "none",
        autoFit: { minFontSize: 12, maxFontSize: 24 } } });
  }
  return elements;
}

/** Grow the detail frame in the same edit as its new children, or decline the whole import. */
export function wikiSectionLayout(section: WikiOutlineSection, frame: PresentationElement, scene: PresentationElement[], createId: () => string) {
  const added = wikiSectionElements(section, frame, createId, scene);
  const margin = Math.round(frame.width * 0.06);
  const height = Math.max(frame.height, ...added.map(box => box.y + box.height + margin - frame.y));
  if (height > PRESENTATION_ELEMENT_SIZE.max) return null;
  return { added, height };
}
