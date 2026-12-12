import { describe, expect, it } from "vitest";
import { boardBranchIndex, boardPasteLines, collapsedBoardIds, makeBoardCard, makeBoardLink } from "./presentation-board";
import { collapseBoardBranch, connectBoardElements, insertBoardCards, insertBoardTopic } from "./presentation-board-edits";
import { boardLayouts, createBoardPath, tidyBoard } from "./presentation-board-layout";
import { presentationRemovalSet } from "./presentation-frames";
import { presentationCameraBounds } from "./presentation-geometry";
import { presentationElementsSchema, type PresentationElement, type PresentationFrameElement } from "./presentation-model";
import { applyGeometryChanges } from "./presentation-transform";

const topic = (id: string, x: number, y: number) => makeBoardCard(id, { x, y }, id, "topic");
const frame = (id: string, x: number, y: number, isGroup = false): PresentationFrameElement => ({
  id, type: "frame", x, y, width: 360, height: 240, rotation: 0, content: { label: id, shape: "rect", color: "", isGroup },
});
const find = (elements: PresentationElement[], id: string) => elements.find(element => element.id === id)!;

describe("presentation board", () => {
  it("creates an editable card per pasted line inside the active detail page", () => {
    const opener = { ...topic("opener", 0, 0), detailId: "detail" };
    const detail = frame("detail", 0, 100000);
    const lines = boardPasteLines("  Alpha \r\n\r\n  Beta\n Gamma  ");
    const elements = insertBoardCards([opener, detail], "detail", lines.map((text, index) => ({ id: `idea-${index}`, text })),
      { x: 180, y: 100120 }, "mint");
    expect(elements.slice(2).map(element => element.parentId)).toEqual(["detail", "detail", "detail"]);
    expect(presentationElementsSchema.parse(elements).slice(2)).toMatchObject([
      { board: { kind: "sticky" }, content: { text: "Alpha", fill: "#ccf3df" } },
      { board: { kind: "sticky" }, content: { text: "Beta" } },
      { board: { kind: "sticky" }, content: { text: "Gamma" } },
    ]);
    const locked = [opener, { ...detail, locked: true }];
    expect(insertBoardCards(locked, "detail", [{ id: "n", text: "No" }], { x: 160, y: 100100 }, "mint")).toBe(locked);
  });

  it("adds children and siblings with glued links, and collapses only the requested descendants", () => {
    const root = topic("start", 0, 0);
    const child = insertBoardTopic([root], null, { id: "child", text: "Child", linkId: "child-link" }, { x: 0, y: 0 }, { id: root.id, mode: "child" });
    const children = insertBoardTopic(child, null, { id: "sibling", text: "Sibling", linkId: "sibling-link" }, { x: 0, y: 0 }, { id: "child", mode: "sibling" });
    expect(boardBranchIndex(children).parents.get("sibling")?.id).toBe(root.id);
    expect(find(children, "sibling").y).toBeGreaterThan(find(children, "child").y);
    const collapsed = collapseBoardBranch(children, null, root.id);
    expect(collapsedBoardIds(collapsed)).toEqual(new Set(["child", "sibling", "child-link", "sibling-link"]));
    expect(collapsedBoardIds(collapseBoardBranch(collapsed, null, root.id)).size).toBe(0);
    expect(presentationRemovalSet(children, ["child"])).toEqual(new Set(["child", "child-link"]));
  });

  it("moves branches with their children, preserves locked topics and prevents recursive reparenting", () => {
    const a = topic("a", 0, 0), b = topic("b", 400, 0), c = topic("c", 750, 0), d = topic("d", 0, 300);
    const elements = [a, b, c, d, makeBoardLink("ab", a, b), makeBoardLink("bc", b, c)];
    const moved = applyGeometryChanges(elements, [{ id: "b", x: b.x + 70, y: b.y - 20 }], 0).elements;
    expect(find(moved, "c")).toMatchObject({ x: c.x + 70, y: c.y - 20 });
    const locked = elements.map(element => element.id === "c" ? { ...element, locked: true } : element);
    expect(find(applyGeometryChanges(locked, [{ id: "b", x: b.x + 70 }], 0).elements, "c").x).toBe(c.x);
    expect(connectBoardElements(elements, null, "c", "a", "new", true)).toBe(elements);
    expect(connectBoardElements(locked, null, "d", "b", "new", true)).toBe(locked);
    const reparented = connectBoardElements(elements, null, "d", "b", "new", true);
    expect(boardBranchIndex(reparented).parents.get("b")?.id).toBe("d");
    expect(find(reparented, "c").x - find(reparented, "b").x).toBe(c.x - b.x);
  });

  it("keeps a deterministic forest when collaborators supply competing parents or a cycle", () => {
    const a = topic("a", 0, 0), b = topic("b", 400, 0), c = topic("c", 750, 0);
    const elements = [a, b, c, makeBoardLink("edge-1", a, b), makeBoardLink("edge-2", c, b), makeBoardLink("edge-3", b, a)];
    const first = boardBranchIndex(elements), reversed = boardBranchIndex([...elements].reverse());
    expect(first.parents.get("b")?.id).toBe("a");
    expect(first.parents.has("a")).toBe(false);
    expect([...reversed.parents.keys()]).toEqual([...first.parents.keys()]);
  });

  it.each(boardLayouts)("tidies visible element bounds in a %s layout without overlap", mode => {
    const elements = Array.from({ length: 8 }, (_, index) => ({ ...topic(`card-${index}`, index * 6, index * 12), rotation: index * 7 }));
    const arranged = tidyBoard(elements, null, [], mode);
    const boxes = arranged.map(presentationCameraBounds);
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        const overlap = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
        expect(overlap).toBe(false);
      }
    }
    expect(presentationElementsSchema.safeParse(arranged).success).toBe(true);
  });

  it("builds and regenerates an overview and ordered group stops while retaining authored steps", () => {
    const a = frame("a", 0, 0, true), b = frame("b", 500, 300, true);
    const elements = [a, b, { ...topic("a-item", 100, 100), parentId: a.id }, ...[topic("b-item", 740, 410)].map(element => ({ ...element, parentId: b.id }))];
    const steps = [{ id: "existing", elementId: "a", notes: "Keep me" }];
    const path = createBoardPath(elements, steps, null, ["b", "a"], "Board overview", "overview", id => `stop-${id}`);
    expect(typeof path).toBe("object");
    if (typeof path === "string") throw new Error(path);
    expect(path.steps.map(step => step.elementId)).toEqual(["overview", "b", "a", "a"]);
    expect(path.steps.at(-1)).toEqual(steps[0]);
    expect(path.bounds.width).toBeGreaterThan(860);
    expect(path.elements.at(-1)).toMatchObject({ content: { boardOverview: true, isGroup: true } });
    const regenerated = createBoardPath(path.elements, path.steps, null, ["a", "b"], "Board overview", "other", id => `replacement-${id}`);
    if (typeof regenerated === "string") throw new Error(regenerated);
    expect(regenerated.elements).toHaveLength(path.elements.length);
    expect(regenerated.steps.map(step => step.id)).toEqual(["stop-overview", "stop-a", "stop-b", "existing"]);
  });
});
