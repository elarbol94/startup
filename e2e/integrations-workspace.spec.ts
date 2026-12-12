import { expect, test, type Page } from "@playwright/test";
import { seedPresentation } from "./helpers/presentation-fixture";

test.use({ viewport: { width: 1440, height: 1000 }, actionTimeout: 20000 });
test.describe.configure({ timeout: 120_000 });

async function openIntegrations(page: Page) {
  await page.getByTestId("workspace-integrations").click();
  const dialog = page.getByRole("dialog", { name: "Integrationen" });
  await expect(dialog.getByRole("tab", { name: "Eintrag verlinken" })).toBeVisible();
  return dialog;
}

test("turns selected ideas into a project and creates a scheduled task on it", async ({ page }) => {
  const view = (id: string, label: string, x: number, y: number) => ({
    id, type: "text", x, y, width: 250, height: 60, rotation: 0, parentId: "frame",
    content: { text: label, fontSize: 24, bold: false, color: "", align: "left" },
  });
  const title = `Presentation project ${Date.now()}`;
  const id = await seedPresentation(page, false, false, [
    { id: "frame", type: "frame", x: 0, y: 0, width: 1000, height: 600, rotation: 0, content: { label: "Overview", shape: "rect", color: "#6366f1" } },
    { id: "group", type: "frame", x: 85, y: 85, width: 765, height: 100, rotation: 0, parentId: "frame", content: { label: "", shape: "none", color: "", isGroup: true } },
    { ...view("a", "Plan an opening workshop", 100, 100), parentId: "group" },
    { ...view("b", "Draft the workshop agenda", 550, 100), parentId: "group" },
    view("c", "Schedule the review", 100, 330),
  ]);
  await page.locator('.react-flow__node[data-id="a"]').click({ position: { x: 10, y: 10 } });
  const projectForm = await openIntegrations(page);
  await projectForm.getByRole("tab", { name: "Projekt", exact: true }).click();
  await projectForm.getByRole("textbox", { name: "Name", exact: true }).fill(title);
  await expect(projectForm.getByRole("textbox", { name: "Aufgabe 1", exact: true })).toHaveValue("Plan an opening workshop");
  await expect(projectForm.getByRole("textbox", { name: "Aufgabe 2", exact: true })).toHaveValue("Draft the workshop agenda");
  await projectForm.getByRole("button", { name: "Projekt erstellen", exact: true }).click();
  const boardHref = await projectForm.getByRole("link", { name: "Eintrag öffnen" }).getAttribute("href");
  expect(boardHref).toMatch(/^\/projects\/[a-z\d]+$/);
  await page.keyboard.press("Escape");

  await page.locator('.react-flow__node[data-id="c"]').click({ position: { x: 10, y: 10 } });
  const taskForm = await openIntegrations(page);
  await expect(taskForm.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Schedule the review");
  await taskForm.getByRole("combobox", { name: "Projekt", exact: true }).selectOption({ label: title });
  await taskForm.getByLabel("Fällig am").fill("2027-01-12");
  await taskForm.getByRole("button", { name: "Aufgabe erstellen", exact: true }).click();
  const taskLink = taskForm.getByRole("link", { name: "Eintrag öffnen" });
  await expect(taskLink).toHaveAttribute("href", new RegExp(`^${boardHref}\\?task=`));
  await page.keyboard.press("Escape");
  await expect.poll(async () => {
    const response = await page.request.get(`/api/wiki/presentations/${id}`);
    const deck = await response.json() as { elements: Array<{ content: { text?: string; runs?: Array<{ href?: string }> } }> };
    return deck.elements.some((element) => element.content.text === "Schedule the review" && element.content.runs?.some(run => run.href?.startsWith(boardHref!)));
  }).toBe(true);
  await page.goto(boardHref!);
  for (const title of ["Plan an opening workshop", "Draft the workshop agenda", "Schedule the review"]) {
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  }
});

test("refreshes an accounting chart and keeps its live data out of the stored deck", async ({ page, playwright, baseURL }) => {
  const id = await seedPresentation(page);
  const dialog = await openIntegrations(page);
  await dialog.getByRole("tab", { name: "Buchhaltung", exact: true }).click();
  await dialog.getByLabel("Jahr", { exact: true }).fill("2026");
  await dialog.getByRole("combobox", { name: "Kennzahl", exact: true }).selectOption("income");
  await dialog.getByRole("button", { name: "Daten aktualisieren" }).click();
  await expect(dialog.getByTestId("accounting-chart-preview").getByRole("img", { name: "Bruttoeinnahmen 2026 (€)" })).toBeVisible();
  await dialog.getByRole("button", { name: "Diagramm einfügen" }).click();
  await expect(page.getByRole("img", { name: "Bruttoeinnahmen 2026 (€)" })).toBeVisible();
  await expect.poll(async () => {
    const response = await page.request.get(`/api/wiki/presentations/${id}`);
    const deck = await response.json() as { elements: Array<{ content: { accounting?: unknown; data?: unknown } }> };
    return deck.elements.find(({ content }) => content.accounting)?.content;
  }).toMatchObject({ accounting: { year: 2026, metric: "income" }, data: [{ label: "", value: 0 }] });
  const publicClient = await playwright.request.newContext({ baseURL });
  try {
    expect((await publicClient.get(`/api/wiki/presentations/${id}/integrations/accounting?year=2026&metric=income`)).status()).toBe(401);
  } finally {
    await publicClient.dispose();
  }
});
