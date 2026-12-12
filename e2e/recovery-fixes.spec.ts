import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { placeAtCenter, seedPresentation } from "./helpers/presentation-fixture";
import type { PresentationSnapshot, PresentationTextElement } from "../src/modules/wiki/lib/presentation";

test.use({ viewport: { width: 1440, height: 1000 }, permissions: ["clipboard-read", "clipboard-write"] });

const transport = (id: string) => new RegExp(`/api/wiki/collaboration/presentation/${id}(?:[?].*)?$`);
const titleField = (page: Page) => page.getByRole("textbox", { name: "Titel der Präsentation" });
const saved = (page: Page) => expect(page.getByTestId("collaboration-status")).toContainText("Gespeichert");
const deck = async (page: Page, id: string): Promise<PresentationSnapshot> => (await page.request.get(`/api/wiki/presentations/${id}`)).json();

const firstText = async (page: Page, id: string) => (await deck(page, id)).elements.find((element): element is PresentationTextElement => element.id === "a" && element.type === "text");

test("exports a rejected draft and reopens the saved version without retrying the draft", async ({ page }) => {
  const id = await seedPresentation(page);
  const savedTitle = (await deck(page, id)).title;
  let rejectedAttempts = 0;
  const url = transport(id);
  await page.route(url, route => {
    const request = route.request();
    if (request.method() !== "POST" || !request.postDataJSON()?.update) return route.continue();
    rejectedAttempts++;
    return route.fulfill({ status: 400, json: { error: "Invalid collaboration update" } });
  });

  const title = titleField(page);
  await title.fill("Rejected title");
  await title.blur();
  const recovery = page.getByTestId("presentation-recovery");
  await expect(recovery).toContainText("Der Server hat deine Änderungen abgelehnt");
  await expect(title).toHaveValue("Rejected title");
  expect((await deck(page, id)).title).toBe(savedTitle);

  await recovery.getByRole("button", { name: "Gespeicherte Version öffnen" }).click();
  await expect(recovery).toContainText("Ein abgelehnter Entwurf ist verfügbar");
  await expect(title).toHaveValue(savedTitle);
  await expect(title).toBeEnabled();
  await saved(page);
  expect(rejectedAttempts).toBe(1);

  const downloading = page.waitForEvent("download");
  await recovery.getByRole("button", { name: "Entwurf herunterladen" }).click();
  const download = await downloading;
  expect(JSON.parse(await readFile(await download.path(), "utf8"))).toMatchObject({ title: "Rejected title", update: expect.any(String) });

  await page.unroute(url);
  await title.fill("Saved after recovery");
  await title.blur();
  await expect.poll(async () => (await deck(page, id)).title).toBe("Saved after recovery");
});

test("shows a visible warning for an unsaved edit without local recovery until it is acknowledged", async ({ page }) => {
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("wiki-collaboration:")) throw new DOMException("Storage full", "QuotaExceededError");
      set.call(this, key, value);
    };
  });
  const id = await seedPresentation(page);
  const url = transport(id);
  await page.route(url, route => route.request().method() === "POST" ? route.abort() : route.continue());
  const title = titleField(page);
  await title.fill("Pending without local recovery");
  await title.blur();
  const header = page.getByTestId("presentation-ribbon");
  const warning = header.getByText("Nicht gespeichert. Lokale Wiederherstellung ist nicht verfügbar.");
  await expect(warning).toBeVisible();
  await expect(header.getByText("Offline – Änderungen werden lokal gehalten")).toHaveCount(0);
  expect((await deck(page, id)).title).not.toBe("Pending without local recovery");

  await page.unroute(url);
  await expect.poll(async () => (await deck(page, id)).title).toBe("Pending without local recovery");
  await saved(page);
  await expect(warning).toHaveCount(0);
});

test("filters a 5,001-character paste before collaboration and saves the 5,000-character boundary", async ({ page }) => {
  const id = await seedPresentation(page);
  const responses: number[] = [];
  page.on("response", response => {
    if (transport(id).test(response.url()) && response.request().method() === "POST") responses.push(response.status());
  });
  const box = page.getByTestId("rf__node-a");
  await box.dblclick();
  const editor = box.locator('[contenteditable="true"]');
  await expect(editor).toHaveText("First idea");
  await page.keyboard.press("Control+a");
  await page.evaluate(() => navigator.clipboard.writeText("Z".repeat(5001)));
  await page.keyboard.press("Control+v");
  await expect(page.getByText(/Text ist auf 5\.000 Zeichen/)).toBeVisible();
  await expect(editor).toHaveText("First idea");
  expect((await firstText(page, id))?.content.text).toBe("First idea");

  await page.evaluate(() => navigator.clipboard.writeText("Z".repeat(5000)));
  await page.keyboard.press("Control+v");
  await expect.poll(async () => (await firstText(page, id))?.content.text.length).toBe(5000);
  expect(responses.filter(status => status >= 400)).toEqual([]);
});

test("merges a frame deletion with a text box inserted inside it by a peer", async ({ page, context }) => {
  const frame = { id: "frame", type: "frame", x: 0, y: 0, width: 960, height: 540, rotation: 0, content: { label: "Frame", shape: "rect", color: "" } };
  const id = await seedPresentation(page, false, false, [frame], { waitFor: "frame" });
  const peer = await context.newPage();
  let disconnect = false;
  await peer.route(transport(id), route => {
    const request = route.request();
    if (new URL(request.url()).searchParams.has("stream") || (disconnect && request.method() === "POST")) return route.abort();
    return route.continue();
  });
  await peer.goto(page.url());
  await saved(peer);
  disconnect = true;
  await peer.locator('[data-id="frame"] [data-frame-label]').click();
  await peer.keyboard.press("Delete");
  await expect(peer.getByTestId("rf__node-frame")).toHaveCount(0);

  await page.getByRole("button", { name: "Text", exact: true }).click();
  await placeAtCenter(page);
  await expect.poll(async () => (await deck(page, id)).elements.map(({ type, parentId }) => [type, parentId ?? null])).toEqual([["frame", null], ["text", "frame"]]);

  disconnect = false;
  await expect.poll(async () => (await deck(page, id)).elements.map(({ type, parentId }) => [type, parentId ?? null])).toEqual([["text", null]]);
  await saved(peer);
  await expect(peer.getByRole("button", { name: "Text", exact: true })).toBeEnabled();
});
