import { expect, test, type Page } from "@playwright/test";
import { seedPresentation } from "./helpers/presentation-fixture";

test.use({ viewport: { width: 1440, height: 1000 } });

const canvas = (page: Page) => page.locator("[data-presentation-canvas]");
const shape = (page: Page, text: string) => canvas(page).locator(".react-flow__node-shape").filter({ hasText: text });
const inline = (page: Page) => canvas(page).locator("[contenteditable=true]");
const snapshot = async (page: Page, id: string) => (await page.request.get(`/api/wiki/presentations/${id}`)).json() as Promise<{
  elements: {
    id: string;
    x: number;
    y: number;
    board?: { kind: string; collapsed?: boolean };
    content: { text?: string; boardOverview?: boolean; connection?: { fromId?: string; toId?: string } };
  }[];
  steps: { elementId: string; boardGenerated?: boolean }[];
}>;

async function startBoard(page: Page) {
  const id = await seedPresentation(page, false, false, [], { steps: [], waitFor: null });
  await page.getByTestId("workspace-brainstorm").click();
  await expect(page.getByTestId("board-tools")).toBeVisible();
  return id;
}

test("keyboard creates child and sibling topics and a collapsed branch persists", async ({ page }) => {
  const id = await startBoard(page);
  await page.getByTestId("board-topic").click();
  await expect(inline(page)).toBeFocused();
  await page.keyboard.insertText("Workshop");
  await page.keyboard.press("Tab");
  await expect(shape(page, "Workshop")).toHaveCount(1);
  await expect(inline(page)).toBeFocused();
  await page.keyboard.insertText("First branch");
  await page.keyboard.press("Enter");
  await expect(shape(page, "First branch")).toHaveCount(1);
  await expect(inline(page)).toBeFocused();
  await page.keyboard.insertText("Second branch");
  await page.keyboard.press("Escape");

  await canvas(page).getByRole("button", { name: "Übersicht", exact: true }).click();
  await shape(page, "Workshop").click();
  await page.getByTestId("board-toggle").click();
  await expect(shape(page, "First branch")).toHaveCount(0);
  await expect(shape(page, "Second branch")).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page, id)).elements.find(element => element.content.text === "Workshop")?.board?.collapsed).toBe(true);
  await page.reload();
  await expect(page.getByTestId("board-tools")).toBeVisible();
  await expect(shape(page, "Second branch")).toHaveCount(0);
  await canvas(page).getByRole("button", { name: "Übersicht", exact: true }).click();
  await shape(page, "Workshop").click();
  await page.getByTestId("board-toggle").click();
  await expect(shape(page, "First branch")).toHaveCount(1);
  await expect(shape(page, "Second branch")).toHaveCount(1);
  const saved = await snapshot(page, id);
  const root = saved.elements.find(element => element.content.text === "Workshop")!;
  expect(saved.elements.filter(element => element.board?.kind === "branch").map(element => element.content.connection?.fromId)).toEqual([root.id, root.id]);
});

test("pasted ideas can be laid out and turned into a presentation path", async ({ page }) => {
  const id = await startBoard(page);
  await page.getByTestId("board-paste").click();
  await page.getByTestId("board-paste-input").fill("Define outcome\n\nCompare options\nAssign owners");
  await page.getByTestId("board-paste-submit").click();
  await expect(canvas(page).locator(".react-flow__node-shape")).toHaveCount(3);
  await page.getByTestId("board-layout").click();
  await page.getByTestId("board-layout-process").click();
  await expect.poll(async () => {
    const cards = (await snapshot(page, id)).elements.filter(element => element.board?.kind === "sticky");
    return [cards.length, new Set(cards.map(card => card.y)).size];
  }).toEqual([3, 1]);
  await page.getByTestId("board-path").click();
  await expect.poll(async () => (await snapshot(page, id)).steps.length).toBe(4);
  const saved = await snapshot(page, id);
  const overview = saved.elements.find(element => element.content.boardOverview)!;
  const notes = saved.elements.filter(element => element.board?.kind === "sticky");
  expect(saved.steps.map(step => step.elementId)).toEqual([overview.id, ...notes.map(note => note.id)]);
  expect(saved.steps.every(step => step.boardGenerated)).toBe(true);
});
