import { expect, test } from "@playwright/test";
import { seedPresentation, fileMenu } from "./helpers/presentation-fixture";

test.use({viewport:{width:1440,height:950}, actionTimeout: 20000});
test.setTimeout(150000);

test("switches modes, bookmarks, checkpoints and publishes only the reviewed object", async ({ page }) => {
  const id = await seedPresentation(page,true);
  await page.getByTestId("workspace-brainstorm").click();
  await expect(page.getByTestId("board-tools")).toBeVisible();
  await page.getByTestId("workspace-focus").click();
  await expect(page.getByTestId("presentation-ribbon")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("workspace-design").click();
  await page.getByTestId("workspace-find").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("First idea");
  await dialog.getByRole("button",{name:"Lesezeichen umschalten"}).click();
  await dialog.getByRole("button",{name:"First idea"}).click();
  await page.getByTestId("workspace-find").click();
  await dialog.getByRole("button",{name:"Lesezeichen auf diesem Gerät"}).click();
  await expect(dialog.getByText("Second idea")).toHaveCount(0);
  await dialog.getByRole("button",{name:"First idea"}).click();
  await page.getByTestId("workspace-preview").click();
  await expect(dialog.getByRole("status")).toContainText("1 Medien geprüft");
  await dialog.getByRole("checkbox").check();
  await page.getByTestId("workspace-publish").click();
  const field = dialog.getByRole("textbox");
  await expect(field).toBeVisible();
  const link = await field.inputValue();
  const response = await page.request.get(link);
  expect(response.ok()).toBe(true);
  const html = await response.text();
  const audience = await page.context().newPage();
  await audience.goto(link);
  await expect(audience.locator("[data-element]")).toHaveCount(1);
  await expect(audience.locator("[data-element]")).toContainText("First idea");
  await audience.close();
  expect(html).not.toContain("Second idea");
  const saved = await (await page.request.get("/api/wiki/presentations/"+id)).json();
  const media = saved.elements.find((e:{type:string}) => e.type === "image");
  expect((await page.request.get(link+"/media/"+media.content.attachmentId)).status()).toBe(404);
  await page.keyboard.press("Escape");
  await fileMenu(page,"Versionen");
  await dialog.getByRole("textbox").fill("Before workshop");
  await dialog.getByRole("button",{name:"Version speichern"}).click();
  await expect(dialog.getByText("Before workshop")).toBeVisible();
});

test("jumps between stops, returns and clears temporary annotations", async ({ page }) => {
  const id = await seedPresentation(page,false,false,undefined,{steps:[{id:"s1",elementId:"frame"},{id:"s2",elementId:"a"}]});
  await page.goto("/wiki/presentations/"+id+"/present");
  await expect(page.getByTestId("rf__node-a")).toBeInViewport();
  await page.getByTestId("workspace-pen").click();
  await page.mouse.move(350,350);
  await page.mouse.down();
  await page.mouse.move(550,500,{steps:10});
  await page.mouse.up();
  await expect(page.getByTestId("workspace-ink").locator("polyline")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.getByTestId("workspace-branch").selectOption("1");
  await expect(page.getByTestId("workspace-ink")).toHaveCount(0);
  await page.getByTestId("workspace-return").click();
  await expect(page.getByTestId("workspace-return")).toHaveCount(0);
  await page.getByTestId("workshop-audience").click();
  await expect(page.getByTestId("workshop-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("presentation-player")).toBeVisible();
});

test("edits a disconnected worksheet and restores text with undo", async ({ page, context }) => {
  await seedPresentation(page);
  await context.setOffline(true);
  await page.getByTestId("workspace-backup").click();
  const download = page.waitForEvent("download");
  await page.getByText("Offline-Textblatt herunterladen").click();
  const file = test.info().outputPath("worksheet.html");
  await (await download).saveAs(file);
  const sheet = await context.newPage();
  await sheet.goto("file://"+file);
  await sheet.getByRole("textbox").nth(1).fill("Offline idea");
  const save = sheet.waitForEvent("download");
  await sheet.getByRole("button").click();
  const backup = test.info().outputPath("workspace.json");
  await (await save).saveAs(backup);
  await sheet.close();
  await context.setOffline(false);
  await page.getByRole("dialog").locator('input[type="file"]').setInputFiles(backup);
  await page.getByRole("button",{name:"Board ersetzen"}).click();
  await expect(page.getByTestId("rf__node-a")).toContainText("Offline idea");
  await page.locator("[data-presentation-canvas]").focus();
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("rf__node-a")).toContainText("First");
});

test("starts a blank board, captures ideas by double click and drags a connector", async ({ page }) => {
  await seedPresentation(page);
  await page.goto("/wiki/presentations");
  await page.getByRole("button", { name:"Neu", exact:true }).click();
  await page.getByRole("menuitem", { name:"Leer oder aus Vorlage" }).click();
  await page.getByTestId("workspace-new-board").click();
  await expect(page.getByTestId("board-sticky")).toBeEnabled();
  const surface = page.locator("[data-presentation-canvas]");
  for (const [x, text] of [[320,"First note"],[760,"Last note"]] as const) {
    await surface.locator(".react-flow__pane").dblclick({ position:{x,y:260} });
    await expect(surface.locator("[contenteditable=true]")).toBeFocused();
    await page.keyboard.insertText(text);
    await page.keyboard.press("Escape");
  }
  await surface.locator(".react-flow__node-shape").filter({hasText:"First note"}).click();
  await page.getByTestId("workspace-connect").dragTo(surface.locator(".react-flow__node-shape").filter({hasText:"Last note"}));
  await expect(surface.locator(".react-flow__node-shape")).toHaveCount(3);
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByTestId("board-tools")).toBeVisible();
  expect(await surface.evaluate(element => element.clientHeight)).toBeGreaterThan(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path:test.info().outputPath("mobile-board.png")});
});

test("finds the last object on a full board and refuses an extra note", async ({ page }) => {
  const elements = Array.from({length:500}, (_, i) => ({
    id:"idea-"+i, type:"shape", board:{kind:"sticky"}, x:i%25*240, y:Math.floor(i/25)*180,
    width:220, height:154, rotation:0, content:{shape:"roundedRect",text:"Draft idea "+i,fontSize:23,fill:"#fff2ae"},
  }));
  await seedPresentation(page,false,false,elements,{steps:[], waitFor:null});
  await page.getByTestId("workspace-brainstorm").click();
  await expect(page.getByTestId("board-sticky")).toBeDisabled();
  await page.getByTestId("workspace-find").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Draft idea 499");
  await dialog.getByRole("button",{name:"Draft idea 499"}).click();
  await expect(page.getByTestId("rf__node-idea-499")).toBeInViewport();
  await expect(page.getByTestId("rf__node-idea-499")).toHaveClass(/selected/);
});
