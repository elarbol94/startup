import { describe, expect, it } from "vitest";
import { presentationElementsSchema, type PresentationElement } from "./presentation-model";
import { wikiSectionLayout } from "./presentation-wiki-import";

const frame: PresentationElement = { id: "page", type: "frame", x: 90, y: 100_000, width: 960, height: 540, rotation: 0, content: { shape: "rect", label: "Page", color: "" } };
const section = { id: "s1", title: "Heading", level: 1, lines: ["First", "Second"] };

describe("wiki section layout", () => {
  it("appends sections without overlapping, moving old content or compounding the height", () => {
    let n = 0;
    let page = frame;
    const content: PresentationElement[] = [];
    for (let i = 0; i < 6; i++) {
      const { added, height } = wikiSectionLayout(section, page, [page, ...content], () => String(++n))!;
      expect(added).toHaveLength(2);
      expect(added[0].y).toBeGreaterThan(Math.max(page.y, ...content.map(e => e.y + e.height)));
      expect(added[1].y).toBeGreaterThan(added[0].y + added[0].height);
      expect(added[1].y + added[1].height).toBeLessThan(page.y + height);
      expect(height).toBeLessThanOrEqual((i + 1) * frame.height);
      content.push(...added);
      page = { ...page, height };
    }
    expect(presentationElementsSchema.safeParse([page, ...content]).success).toBe(true);
  });

  it("clears rotated objects and refuses overflow at the frame limit", () => {
    const object = { ...frame, id: "object", rotation: 90, height: 20 };
    const layout = wikiSectionLayout(section, frame, [object], () => crypto.randomUUID())!;
    expect(layout.added[0].y).toBeGreaterThan(frame.y + 490);
    expect(wikiSectionLayout(section, frame, [{ ...object, y: frame.y + 19_500 }], () => crypto.randomUUID())).toBeNull();
  });
});
