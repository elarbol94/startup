import { expect, test } from "@playwright/test";
import { seedPresentation } from "./helpers/presentation-fixture";

test.setTimeout(120_000);
test.use({ actionTimeout: 20_000, viewport: { width: 1440, height: 940 } });
const frame = (id: string, x: number) => ({ id, type: "frame", x, y: 0, width: 960, height: 540, rotation: 0, content: { label: id, shape: "rect", color: "" } });
const shape = (id: string, x: number, parentId: string) => ({ id, parentId, type: "shape", x, y: 90, width: 360, height: 160, rotation: 0, content: { shape: "roundedRect", text: id, fill: "#c8f4ec", stroke: "#182431", strokeWidth: 2, opacity: 1 } });
const slides = [frame("a", 0), shape("ONE", 100, "a"), frame("b", 1900), shape("TWO", 2100, "b")];
const steps = [{ id: "p1", elementId: "a", notes: "PRIVATE_NOTE" }, { id: "p2", elementId: "b" }];

test("late followers keep the host's deck after a stop is removed", async ({ page, context, browser }) => {
  const id = await seedPresentation(page, false, false, slides, { steps, waitFor: "ONE" });
  const host = await context.newPage();
  await host.goto(`/wiki/presentations/${id}/present?mode=path`);
  const player = host.getByTestId("presentation-player");
  await player.getByRole("button", { name: "Live-Sitzung starten" }).click();
  const code = (await player.getByTitle("Follow-Link kopieren").innerText()).trim();

  await page.getByRole("button", { name: "Weg", exact: true }).click();
  await page.getByRole("button", { name: "Station entfernen", exact: true }).first().click();
  await expect.poll(async () => {
    const saved = await (await page.request.get(`/api/wiki/presentations/${id}`)).json();
    return saved.steps.map((step: { id: string }) => step.id);
  }).toEqual(["p2"]);
  const follower = await context.newPage();
  await follower.goto(`/wiki/presentations/follow/${code}`);
  await expect(follower.getByTestId("rf__node-ONE")).toBeInViewport();
  await expect(follower.getByTestId("rf__node-TWO")).not.toBeInViewport();
  expect(await follower.content()).not.toContain("PRIVATE_NOTE");
  const anonymous = await browser.newContext();
  expect((await anonymous.request.get(`/api/wiki/presentations/live/${code}`)).status()).toBe(401);
  await anonymous.close();

  await host.keyboard.press("ArrowRight");
  await expect(follower.getByTestId("rf__node-TWO")).toBeInViewport({ timeout: 10000 });
  await expect(follower.getByTestId("rf__node-ONE")).not.toBeInViewport();
  await host.keyboard.press("Home");
  await expect(follower.getByTestId("rf__node-ONE")).toBeInViewport({ timeout: 10000 });
  await expect(follower.getByTestId("rf__node-TWO")).toBeInViewport();
  await player.getByRole("button", { name: "Präsentation beenden" }).click();
  await expect(follower.getByText("Die Live-Präsentation ist beendet")).toBeVisible({ timeout: 10000 });
});

test("followers see the initial Free mode overview", async ({ page, context }) => {
  const id = await seedPresentation(page, false, false, slides, { steps, waitFor: "ONE" });
  await page.goto(`/wiki/presentations/${id}/present?mode=free`);
  await page.getByRole("button", { name: "Live-Sitzung starten" }).click();
  const code = (await page.getByTitle("Follow-Link kopieren").innerText()).trim();
  const follower = await context.newPage();
  await follower.goto(`/wiki/presentations/follow/${code}`);
  await expect(follower.getByTestId("rf__node-ONE")).toBeInViewport({ timeout: 10000 });
  await expect(follower.getByTestId("rf__node-TWO")).toBeInViewport();
  await page.getByRole("button", { name: "Live-Sitzung beenden" }).click();
});

test("an idle touch reveals controls before activating them", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const id = await seedPresentation(page, false, false, undefined, { steps: [{ id: "s1", elementId: "a" }, { id: "s2", elementId: "b" }] });
  await page.goto(`/wiki/presentations/${id}/present`);
  const controls = page.getByTestId("presentation-controls");
  await expect(controls).toHaveAttribute("data-hidden", "true", { timeout: 10000 });
  const next = controls.getByRole("button", { name: "Nächste Station" });
  const rect = (await next.boundingBox())!;
  await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect(controls).not.toHaveAttribute("data-hidden", "true");
  await expect(controls.getByRole("status")).toHaveText("1 / 2");
  await next.tap();
  await expect(controls.getByRole("status")).toHaveText("2 / 2");
  await context.close();
});

test("saved notes leave timer controls usable", async ({ page }) => {
  const id = await seedPresentation(page, false, false, undefined, { steps: [{ id: "s1", elementId: "frame", notes: "First" }] });
  await page.goto(`/wiki/presentations/${id}/present/notes`);
  await page.getByRole("textbox", { name: "Sprechernotizen" }).fill("Changed note");
  await page.getByRole("button", { name: "Notizen speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Notizen.*gespeichert/i })).toBeVisible();
  await page.getByRole("button", { name: "Zeit anhalten" }).click();
  await page.getByRole("button", { name: "Zeit zurücksetzen" }).click();
  await expect(page.getByRole("timer")).toHaveText("0:00");
});

test("focusing a standalone object leaves the current path stop unchanged", async ({ page }) => {
  const standalone = { ...shape("extra", 3500, ""), parentId: undefined };
  const id = await seedPresentation(page, false, false, [...slides, standalone], { steps, waitFor: "ONE" });
  await page.goto(`/wiki/presentations/${id}/present?mode=path`);
  const player = page.getByTestId("presentation-player");
  await player.getByRole("button", { name: "Nächste Station" }).click();
  await expect(player.getByRole("status")).toHaveText("2 / 2");
  await player.getByRole("button", { name: "Übersicht" }).click();
  await player.getByTestId("rf__node-extra").click();
  await expect(player).toHaveAttribute("data-focused-element", "extra");
  await expect(player.getByRole("status")).toHaveText("2 / 2");
});
