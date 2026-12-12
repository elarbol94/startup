import { expect, test, type Page } from "@playwright/test";
import type { PresentationSnapshot } from "../src/modules/wiki/lib/presentation";
import { openPane, propertiesTab, seedPresentation } from "./helpers/presentation-fixture";

test.use({ viewport: { width: 1680, height: 1000 } });

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const canvas = (page: Page) => page.locator("[data-presentation-canvas]");
const textCommand = (page: Page) => page.getByRole("button", { name: "Text", exact: true });
const shape = (id: string, x: number, y: number, extra: { parentId?: string; detailId?: string; width?: number } = {}) => ({
  id, type: "shape", x, y, width: 180, height: 100, rotation: 0,
  content: { shape: "rect", fill: "#55aa88", stroke: "#172033", strokeWidth: 2, opacity: 1, text: id }, ...extra,
});
const frame = (id: string, y: number) => ({
  id, type: "frame", x: 0, y, width: 1000, height: 650, rotation: 0, content: { label: id, shape: "rect", color: "" },
});
const fixtures = [
  frame("overview", 0), shape("opener", 100, 100, { parentId: "overview", detailId: "detail" }),
  shape("neighbor", 430, 100, { parentId: "overview" }), frame("detail", 100_000),
  shape("one", 105, 100_150, { parentId: "detail" }), shape("two", 510, 100_150, { parentId: "detail" }),
];
const steps = [{ id: "s1", elementId: "overview" }, { id: "s2", elementId: "detail" }];
const removeDetail = (page: Page) => page.getByRole("button", { name: "Detailseite entfernen", exact: true });
const snapshot = async (page: Page, id: string): Promise<PresentationSnapshot> => (await page.request.get(`/api/wiki/presentations/${id}`)).json();
const saved = (page: Page) => expect(page.getByTestId("collaboration-status").getByText("Gespeichert", { exact: true })).toBeVisible();

async function enterDetail(page: Page) {
  await node(page, "opener").click({ position: { x: 4, y: 25 } });
  await page.locator('[data-detail-badge="open"][data-element-id="opener"]').click();
  await expect(page).toHaveURL(/[?]scene=detail/);
  await expect(node(page, "one")).toBeInViewport();
}

async function openInsert(page: Page) {
  await page.getByRole("tab", { name: "Einfügen", exact: true }).click();
}

test("removing one duplicated link keeps the shared detail and nested content after reopening", async ({ page }) => {
  const nested = fixtures.map((element) => element.id === "one" ? { ...element, detailId: "nested" } : element);
  const contents = [...nested, { ...frame("nested", 100_000), x: 1400 }, shape("inside", 1500, 100_100, { parentId: "nested" })];
  const path = [...steps, { id: "s3", elementId: "nested" }];
  const id = await seedPresentation(page, false, false, contents, { steps: path, waitFor: "opener" });
  await node(page, "opener").click();
  await canvas(page).focus();
  await page.keyboard.press("Control+d");
  const copy = page.locator('.react-flow__node-shape.selected:not([data-id="opener"])');
  await expect(copy).toHaveCount(1);
  const copyId = await copy.getAttribute("data-id");
  await expect.poll(async () => (await snapshot(page, id)).elements.find((element) => element.id === copyId)?.detailId).toBe("detail");
  await openInsert(page);
  await removeDetail(page).click();
  await expect.poll(async () => (await snapshot(page, id)).elements.find((element) => element.id === copyId)?.detailId).toBeUndefined();
  expect((await snapshot(page, id)).steps).toEqual(path);

  await page.reload();
  await enterDetail(page);
  await node(page, "one").click();
  await page.locator('[data-detail-badge="open"][data-element-id="one"]').click();
  await expect(node(page, "inside")).toBeInViewport();

  await page.goto(`/wiki/presentations/${id}`);
  await expect(textCommand(page)).toBeEnabled();
  await node(page, "opener").click({ position: { x: 4, y: 25 } });
  await openInsert(page);
  page.once("dialog", (dialog) => dialog.dismiss());
  await removeDetail(page).click();
  expect((await snapshot(page, id)).elements.find((element) => element.id === "opener")?.detailId).toBe("detail");
  page.once("dialog", (dialog) => dialog.accept());
  await removeDetail(page).click();
  await expect.poll(async () => (await snapshot(page, id)).elements.map((element) => element.id)).toEqual(["overview", "opener", "neighbor", copyId]);
  expect((await snapshot(page, id)).steps).toEqual(steps.slice(0, 1));
});

test("locked detail content prevents removing the last link", async ({ page }) => {
  const locked = fixtures.map((element) => element.id === "one" ? { ...element, locked: true } : element);
  const id = await seedPresentation(page, false, false, locked, { steps, waitFor: "opener" });
  await node(page, "opener").click();
  await openInsert(page);
  await expect(removeDetail(page)).toBeDisabled();
  await saved(page);
  expect((await snapshot(page, id)).elements.map((element) => element.id)).toEqual(fixtures.map((element) => element.id));
});

test("detail connectors and overview objects pasted into a detail stay in that scene", async ({ page }) => {
  const id = await seedPresentation(page, false, false, fixtures, { steps, waitFor: "opener" });
  await node(page, "neighbor").click();
  await canvas(page).focus();
  await page.keyboard.press("Control+c");
  await enterDetail(page);
  await canvas(page).focus();
  await page.keyboard.press("Control+v");
  const pasted = page.locator('.react-flow__node-shape.selected');
  await expect(pasted).toBeInViewport();
  const pastedId = await pasted.getAttribute("data-id");
  await expect.poll(async () => (await snapshot(page, id)).elements.find((element) => element.id === pastedId)?.parentId).toBe("detail");

  await node(page, "one").click();
  await node(page, "two").click({ modifiers: ["Shift"] });
  await expect(page.locator('.react-flow__node-shape.selected')).toHaveCount(2);
  await page.getByRole("button", { name: "Anordnen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Bereiche verbinden", exact: true }).click();
  const getConnector = async () => (await snapshot(page, id)).elements.find((element) => element.type === "shape" && element.content.connection);
  await expect.poll(async () => Boolean(await getConnector())).toBe(true);
  const connector = await getConnector();
  expect(connector).toMatchObject({ parentId: "detail", content: { connection: { fromId: "one", toId: "two" } } });
  await page.reload();
  await expect(node(page, connector!.id)).toBeInViewport();
  await expect(node(page, pastedId!)).toBeInViewport();
  await page.goto(`/wiki/presentations/${id}`);
  await expect(node(page, "opener")).toBeVisible();
  await expect(node(page, connector!.id)).toHaveCount(0);
  await expect(node(page, pastedId!)).toHaveCount(0);
});

test("attaching contained objects skips ancestor frames while attaching an eligible shape", async ({ page }) => {
  const inner = { ...frame("inner", -100), x: -100, width: 1200, height: 850, parentId: "outer" };
  const id = await seedPresentation(page, false, false, [frame("outer", 0), inner, shape("target", 100, 100)], { steps: [{ id: "s1", elementId: "inner" }], waitFor: "inner" });
  await node(page, "inner").click({ position: { x: 30, y: 1 } });
  await expect(node(page, "inner")).toHaveClass(/selected/);
  await openPane(page, "Eigenschaften");
  await propertiesTab(page, "Größe und Position");
  await page.getByRole("button", { name: "Enthaltene Objekte zuordnen", exact: true }).click();
  await expect.poll(async () => (await snapshot(page, id)).elements.map((element) => [element.id, element.parentId ?? null])).toEqual([["outer", null], ["inner", "outer"], ["target", "inner"]]);
  await expect(textCommand(page)).toBeEnabled();
});

test("an oversized grouping leaves the editor and its next edit usable", async ({ page }) => {
  const id = await seedPresentation(page, false, false, [shape("a", 100, 100, { width: 300 }), shape("b", 21_100, 100, { width: 300 })], { steps: [], waitFor: "a" });
  await canvas(page).focus();
  await page.keyboard.press("Control+a");
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
  await page.keyboard.press("Control+g");
  await expect(page.locator(".react-flow__node-frame")).toHaveCount(0);
  await expect(textCommand(page)).toBeEnabled();
  await page.keyboard.press("Control+d");
  await expect.poll(async () => (await snapshot(page, id)).elements.length).toBe(4);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await snapshot(page, id)).elements.map((element) => element.id)).toEqual(["a", "b"]);
});

test("adding a detail reaches 500 stops and scene controls respect the deck-wide limit", async ({ page }) => {
  const content = [frame("overview", 0), shape("opener", 100, 100, { parentId: "overview" }), shape("neighbor", 430, 100, { parentId: "overview" })];
  const path = Array.from({ length: 499 }, (_, index) => ({ id: `step-${index}`, elementId: "overview" }));
  const id = await seedPresentation(page, false, false, content, { steps: path, waitFor: "opener" });
  await node(page, "opener").click();
  await openInsert(page);
  const create = page.getByTestId("ribbon-open-detail");
  await expect(create).toHaveAccessibleName("Detailseite erstellen");
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page).toHaveURL(/[?]scene=/);
  await expect.poll(async () => (await snapshot(page, id)).steps.length).toBe(500);
  const detail = (await snapshot(page, id)).elements.find((element) => element.id === "opener")?.detailId;
  await expect(node(page, detail!)).toBeInViewport();
  await node(page, detail!).locator("[data-frame-label]").click();
  await page.getByRole("tab", { name: "Start", exact: true }).click();
  const rail = page.getByRole("button", { name: "Weg", exact: true });
  if (await rail.getAttribute("aria-expanded") !== "true") await rail.click();
  await expect(page.getByRole("button", { name: "Auswahl als Station", exact: true })).toBeDisabled();
  await page.goto(`/wiki/presentations/${id}`);
  await expect(textCommand(page)).toBeEnabled();
  await node(page, "neighbor").click();
  await openInsert(page);
  await expect(create).toHaveAccessibleName("Detailseite erstellen");
  await expect(create).toBeDisabled();
  expect((await snapshot(page, id)).elements).toHaveLength(4);
});
