import { expect, test } from "@playwright/test";
import { fileMenu, seedPresentation } from "./helpers/presentation-fixture";

const linkedDetail = [
  { id: "frame", type: "frame", x: 0, y: 0, width: 1000, height: 650, rotation: 0, content: { label: "Overview", shape: "rect", color: "" } },
  { id: "opener", type: "shape", parentId: "frame", detailId: "detail", x: 120, y: 180, width: 300, height: 140, rotation: 0, content: { shape: "roundedRect", fill: "#d2daff", stroke: "#172033", strokeWidth: 2, opacity: 1, text: "Open the detail" } },
  { id: "detail", type: "frame", x: 0, y: 100000, width: 960, height: 540, rotation: 0, content: { label: "Detail only", shape: "rect", color: "" } },
  { id: "detailText", type: "text", parentId: "detail", x: 60, y: 100060, width: 800, height: 90, rotation: 0, content: { text: "Detail body", fontSize: 40, bold: true, align: "left", color: "#172033" } },
];

test.use({ viewport: { width: 1440, height: 1000 }, contextOptions: { reducedMotion: "reduce" } });
test.setTimeout(120_000);

test("off-path detail opens and returns in Present, public and offline playback", async ({ page, browser }) => {
  const id = await seedPresentation(page, false, false, linkedDetail, { steps: [{ id: "s1", elementId: "frame" }, { id: "s2", elementId: "detail" }], settings: { motion: "system" }, waitFor: "opener" });
  const publish = await page.request.post(`/api/wiki/presentations/${id}/studio`, { data: { action: "public", enabled: true } });
  expect(publish.ok(), await publish.text()).toBe(true);
  const { token } = await publish.json();
  const offline = await page.request.get(`/api/wiki/presentations/${id}/offline`);
  expect(offline.ok(), await offline.text()).toBe(true);
  await page.goto(`/wiki/presentations/${id}/present`);
  const opener = page.locator('.react-flow__node[data-id="opener"]');
  await opener.click();
  await opener.click();
  await expect(page.getByTestId("presentation-player")).toHaveAttribute("data-scene", "detail");
  await expect(page.getByText("Detail body", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Eine Leinwand nach oben" }).click();
  await expect(page.getByTestId("presentation-player")).toHaveAttribute("data-scene", "overview");
  const anonymous = await browser.newContext({ baseURL: new URL(page.url()).origin, reducedMotion: "reduce", viewport: { width: 1440, height: 1000 } });
  try {
    const view = await anonymous.newPage();
    const publicResponse = await view.goto(`/share/presentations/${token}`);
    expect(publicResponse?.status()).toBe(200);
    for (const delivery of ["public", "offline"]) {
      if (delivery === "offline") {
        await view.goto("about:blank");
        await anonymous.setOffline(true);
        await view.setContent(await offline.text());
      }
      const target = view.locator('[data-element="opener"]');
      const detail = view.locator('[data-element="detailText"]');
      await expect(view.locator("#counter")).toHaveText("1 / 1");
      await expect(view.locator("#next")).toBeDisabled();
      await target.click();
      await expect(detail).toHaveCSS("opacity", "0");
      await target.click();
      await expect(detail).toHaveCSS("opacity", "1");
      await expect(detail).toBeInViewport({ ratio: 0.99 });
      await expect(detail).not.toHaveAttribute("inert");
      await expect(target).toHaveAttribute("inert");
      await view.locator("#previous").click();
      await expect(target).toHaveCSS("opacity", "1");
      await expect(detail).toHaveAttribute("inert");
      await expect(view.locator("#next")).toBeDisabled();
    }
  } finally {
    await anonymous.close();
  }
});

test("PDF export fits a populated canvas without authored path stops", async ({ page }) => {
  const id = await seedPresentation(page, false, false, linkedDetail.slice(0, 2).map((element) => ({ ...element, detailId: undefined })), { steps: [], waitFor: "opener" });
  const popup = page.context().waitForEvent("page");
  await fileMenu(page, "PDF-Export");
  const printPage = await popup;
  const print = printPage.getByTestId("presentation-print");
  await expect(print).toBeVisible();
  await expect(print.locator("section")).toHaveCount(1);
  await expect(print.getByText("Open the detail", { exact: true })).toBeInViewport({ ratio: 0.999 });
  await printPage.close();
  await page.getByTestId("presentation-start").getByRole("link").click();
  await expect(page.getByTestId("presentation-player")).toHaveAttribute("data-mode", "free");
  await expect(page.getByTestId("presentation-player").getByText("Open the detail", { exact: true })).toBeVisible();
  await page.goto("/wiki/presentations");
  const card = page.getByTestId("presentation-card").filter({ has: page.locator(`a[href="/wiki/presentations/${id}"]`) });
  await expect(card.getByRole("link", { name: "Präsentieren", exact: true })).toHaveAttribute("href", `/wiki/presentations/${id}/present?mode=free`);
  await card.getByRole("button").click();
  await expect(page.getByRole("menuitem", { name: "PDF-Export" })).toHaveAttribute("href", `/print/presentations/${id}`);
});

test("PPTX re-import preserves a mixed-alignment text box", async ({ page }) => {
  const subject = "Left paragraph\nRight paragraph\nCentered paragraph";
  const id = await seedPresentation(page, false, false, [linkedDetail[0], {
    id: "paragraphs", type: "text", parentId: "frame", x: 120, y: 180, width: 650, height: 190, rotation: 0,
    content: { text: subject, fontSize: 24, bold: false, align: "left", color: "#172033", paragraphs: [{ align: "left" }, { align: "right" }, { align: "center" }] },
  }], { waitFor: "paragraphs" });
  const exported = await page.request.get(`/api/wiki/presentations/${id}/pptx`);
  expect(exported.ok()).toBe(true);
  const buffer = await exported.body();
  const { unzipSync, strFromU8 } = await import("fflate");
  const parts = unzipSync(buffer);
  const slide = strFromU8(parts["ppt/slides/slide1.xml"]);
  expect([...slide.matchAll(/<a:pPr algn="([^"]*)"/g)].map((match) => match[1])).toEqual(["l", "r", "ctr"]);
  const imported = await page.request.post("/api/wiki/presentations/import", { multipart: { file: { name: "Roundtrip-alignment.pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", buffer } } });
  expect(imported.ok(), await imported.text()).toBe(true);
  const { id: roundtrip, warnings } = await imported.json();
  const reread = await (await page.request.get(`/api/wiki/presentations/${roundtrip}`)).json();
  const textBox = reread.elements.find((element: {content: {text?: string}}) => element.content.text === subject);
  expect(textBox?.content.align).toBe("left");
  expect(textBox?.content.paragraphs).toEqual([{}, { align: "right" }, { align: "center" }]);
  expect(warnings).toEqual([]);
});

test("PPTX re-import keeps the editable text on its shape", async ({ page }) => {
  const subject = "Attached shape label";
  const id = await seedPresentation(page, false, false, [linkedDetail[0], {
    ...linkedDetail[1], detailId: undefined, content: { ...linkedDetail[1].content, text: subject, fontSize: 24, bold: true, align: "center", color: "#172033" },
  }], { waitFor: "opener" });
  const exported = await page.request.get(`/api/wiki/presentations/${id}/pptx`);
  expect(exported.ok()).toBe(true);
  const buffer = await exported.body();
  const { unzipSync, strFromU8 } = await import("fflate");
  const slide = strFromU8(unzipSync(buffer)["ppt/slides/slide1.xml"]);
  expect(slide.match(/<p:sp>.*?<\/p:sp>/g)).toHaveLength(1);
  expect(slide).toMatch(/<p:txBody>.*Attached shape label.*<\/p:txBody>/);
  const imported = await page.request.post("/api/wiki/presentations/import", { multipart: { file: { name: "Roundtrip-labeled-shape.pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", buffer } } });
  expect(imported.ok(), await imported.text()).toBe(true);
  const { id: roundtrip, warnings } = await imported.json();
  const reread = await (await page.request.get(`/api/wiki/presentations/${roundtrip}`)).json();
  const shape = reread.elements.find((element: {type: string}) => element.type === "shape");
  const label = reread.elements.find((element: {type: string; content: {text?: string}}) => element.type === "text" && element.content.text === subject);
  expect(shape.content).toMatchObject({ text: subject, align: "center", color: "#172033" });
  expect(label).toBeUndefined();
  expect(warnings).toEqual([]);
});

test("PDF export includes a revealed object outside the current frame", async ({ page }) => {
  const id = await seedPresentation(page, false, false, [linkedDetail[0], {
    ...linkedDetail[3], id: "annotation", parentId: undefined, x: 2000, y: 120, content: { ...linkedDetail[3].content, text: "Revealed annotation" },
  }], { steps: [{ id: "s1", elementId: "frame" }, { id: "s2", elementId: "annotation", action: "fadeIn" }], waitFor: "frame" });
  await page.goto(`/wiki/presentations/${id}/present?mode=path`);
  await expect(page.locator('.react-flow__node[data-id="frame"]')).toBeVisible();
  await page.keyboard.press("ArrowRight");
  const annotation = page.locator('.react-flow__node[data-id="annotation"]');
  await expect(annotation).toHaveCSS("opacity", "1");
  await expect(annotation).toBeInViewport({ ratio: 1 });
  await page.goto(`/print/presentations/${id}`);
  const sheet = page.getByTestId("presentation-print").locator("section").nth(1);
  await expect(sheet).toBeVisible();
  const printBox = (await sheet.boundingBox())!;
  const detailBox = (await sheet.getByText("Revealed annotation", { exact: true }).boundingBox())!;
  expect(detailBox.x).toBeGreaterThanOrEqual(printBox.x);
  expect(detailBox.x + detailBox.width).toBeLessThanOrEqual(printBox.x + printBox.width);
  expect(detailBox.y).toBeGreaterThanOrEqual(printBox.y);
  expect(detailBox.y + detailBox.height).toBeLessThanOrEqual(printBox.y + printBox.height);
  await expect(sheet).toHaveCSS("overflow", "hidden");
});
