import { expect, test } from "@playwright/test";
import { seedPresentation } from "./helpers/presentation-fixture";

test.use({ viewport: { width: 1440, height: 1000 } });

test("drafts frames locally, previews the result and adds the outline in one undoable edit", async ({ page }) => {
  const id = await seedPresentation(page);
  const canvas = page.locator("[data-presentation-canvas]");
  const frames = canvas.locator(".react-flow__node-frame");
  await expect(frames).toHaveCount(1);
  const assistant = page.getByTestId("workspace-assistant");
  await assistant.click();
  const dialog = page.getByTestId("presentation-assistant-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("assistant-prompt").fill("Ladeinfrastruktur ausbauen. Pilot mit Partnern starten. Entscheidung zur Finanzierung.");
  await dialog.getByTestId("assistant-generate-local").click();
  const preview = dialog.getByTestId("assistant-preview");
  await expect(preview.getByTestId("assistant-section")).toHaveCount(3);
  await expect(preview).toContainText("Ladeinfrastruktur ausbauen");
  await expect(frames).toHaveCount(1);
  await dialog.getByTestId("assistant-apply").click();
  await expect(dialog).toBeHidden();
  const rail = page.getByTestId("presentation-frame-rail");
  await expect(rail.getByTestId("presentation-step")).toHaveCount(4);
  await expect(frames).toHaveCount(4);
  await expect.poll(async () => {
    const request = await page.request.get(`/api/wiki/presentations/${id}`);
    if (!request.ok()) return [];
    const saved = await request.json() as { steps: { notes?: string }[] };
    return saved.steps.slice(1).map(({ notes }) => Boolean(notes));
  }).toEqual([true, true, true]);
  await canvas.focus();
  await page.keyboard.press("Control+z");
  await expect(rail.getByTestId("presentation-step")).toHaveCount(1);
  await expect(frames).toHaveCount(1);
});
