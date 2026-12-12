import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { seedPresentation } from "./helpers/presentation-fixture";

test.use({ viewport: { width: 1440, height: 1000 }, actionTimeout: 30_000 });
test.setTimeout(180_000);

test("the workshop synchronizes a timer, private ideas, dot voting and audience messages with a live follower", async ({ page, browser, baseURL }) => {
  const id = await seedPresentation(page);
  const studio = `/api/wiki/presentations/${id}/studio`;
  const endpoint = `/api/wiki/presentations/${id}/workshop`;
  const liveEndpoint = `/api/wiki/presentations/${id}/live`;
  const audienceContext = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const anonymous = await browser.newContext({ baseURL });

  try {
    const email = `workshop-${randomUUID()}@example.com`;
    const password = "workshop-viewer-password";
    const account = await page.request.post("/api/auth/admin/create-user", {
      headers: { Origin: baseURL! },
      data: { name: "Workshop Follower", email, password, role: "member" },
    });
    expect(account.ok(), await account.text()).toBe(true);
    const { user } = await account.json();
    const restricted = await page.request.post(studio, { data: { action: "access", restricted: true, coediting: false } });
    expect(restricted.ok(), await restricted.text()).toBe(true);
    const grant = await page.request.post(studio, { data: { action: "member", userId: user.id, role: "view" } });
    expect(grant.ok(), await grant.text()).toBe(true);
    expect((await audienceContext.request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
    expect((await anonymous.request.get(endpoint)).status()).toBe(401);
    expect((await audienceContext.request.post(endpoint, { data: { action: "startTimer", seconds: 120 } })).status()).toBe(403);

    await page.getByTestId("workspace-workshop").click();
    const host = page.getByTestId("workshop-dialog");
    await host.getByRole("spinbutton", { name: "Dauer in Sekunden" }).fill("180");
    await host.getByRole("button", { name: "Timer starten" }).click();
    await expect(host.getByText("Timer läuft", { exact: true })).toBeVisible();
    await host.getByRole("button", { name: "Timer pausieren" }).click();
    await expect(host.getByText("Timer pausiert", { exact: true })).toBeVisible();
    const paused = await host.getByTestId("workshop-countdown").textContent();
    const live = await page.request.post(liveEndpoint, { data: { action: "start", stepIndex: 0 } });
    expect(live.ok(), await live.text()).toBe(true);
    const { code } = await live.json();
    const follower = await audienceContext.newPage();
    await follower.goto(`/wiki/presentations/follow/${code}`);
    await expect(follower.getByTestId("workshop-timer-badge")).toContainText(paused!);
    await follower.getByTestId("workshop-audience").click();
    const audience = follower.getByTestId("workshop-dialog");
    await expect(audience.getByText("Timer pausiert", { exact: true })).toBeVisible();
    await expect(audience.getByRole("button", { name: "Timer fortsetzen" })).toHaveCount(0);
    await host.getByRole("button", { name: "Timer fortsetzen" }).click();
    await expect(audience.getByText("Timer läuft", { exact: true })).toBeVisible();

    await host.getByRole("tab", { name: "Ideensammlung" }).click();
    await host.getByRole("textbox", { name: "Leitfrage" }).fill("Was möchten wir ausprobieren?");
    await host.getByRole("button", { name: "Ideensammlung starten" }).click();
    await audience.getByRole("tab", { name: "Ideensammlung" }).click();
    const idea = "Prototyp mit dem Team testen";
    await audience.getByRole("textbox", { name: "Deine Idee" }).fill(idea);
    await audience.getByRole("button", { name: "Idee einreichen" }).click();
    await expect(audience.getByText(idea, { exact: true })).toBeVisible();
    expect(await (await page.request.get(endpoint)).text()).not.toContain(idea);
    await expect(host.getByText(idea, { exact: true })).toHaveCount(0);
    await host.getByRole("button", { name: "Alle Ideen freigeben" }).click();
    await expect(host.getByText(idea, { exact: true })).toBeVisible();
    await expect(audience.getByRole("list", { name: "Freigegebene Ideen" }).getByText(idea)).toBeVisible();

    await host.getByRole("tab", { name: "Punktabstimmung" }).click();
    await host.getByRole("spinbutton", { name: "Punkte pro Person" }).fill("1");
    await host.getByRole("button", { name: "Abstimmung öffnen" }).click();
    await audience.getByRole("tab", { name: "Punktabstimmung" }).click();
    const addDot = audience.getByRole("button", { name: `Punkt vergeben für ${idea}` });
    await addDot.click();
    await expect(audience.getByText("0 Punkte übrig", { exact: true })).toBeVisible();
    await expect(addDot).toBeDisabled();
    expect(await (await page.request.get(endpoint)).text()).not.toContain("totalDots");
    await host.getByRole("button", { name: "Abstimmung beenden und Ergebnisse anzeigen" }).click();
    await expect(audience.getByText("1 Punkt", { exact: true })).toBeVisible();

    await audience.getByRole("tab", { name: "Fragen und Feedback" }).click();
    await audience.getByRole("textbox", { name: "Deine Nachricht" }).fill("Können wir den Termin verschieben?");
    await audience.getByRole("button", { name: "Nachricht senden" }).click();
    await expect(audience.getByText("Können wir den Termin verschieben?", { exact: true })).toBeVisible();
    await audience.getByRole("combobox", { name: "Nachrichtenart" }).selectOption("feedback");
    await audience.getByRole("textbox", { name: "Deine Nachricht" }).fill("Die Übungen waren hilfreich.");
    await audience.getByRole("button", { name: "Nachricht senden" }).click();
    await host.getByRole("tab", { name: "Fragen und Feedback" }).click();
    const question = host.getByRole("listitem").filter({ hasText: "Können wir den Termin verschieben?" });
    await expect(question).toContainText("Workshop Follower");
    await expect(host.getByText("Die Übungen waren hilfreich.", { exact: true })).toBeVisible();
    await question.getByRole("button", { name: "Als gelesen markieren" }).click();
    await expect(audience.getByText("Gelesen", { exact: true })).toBeVisible();

    const heartbeat = await page.request.post(liveEndpoint, { data: { action: "publish", code, stepIndex: 0 } });
    expect(heartbeat.ok(), await heartbeat.text()).toBe(true);
    await follower.reload();
    await follower.getByTestId("workshop-audience").click();
    await audience.getByRole("tab", { name: "Punktabstimmung" }).click();
    await expect(audience.getByText("1 Punkt", { exact: true })).toBeVisible();
    const revoke = await page.request.post(studio, { data: { action: "member", userId: user.id, role: "remove" } });
    expect(revoke.ok(), await revoke.text()).toBe(true);
    await expect(audience.getByText("Du hast keinen Zugriff mehr auf diese Workshop-Funktion.", { exact: true })).toBeVisible();
    await expect(audience.getByText(idea, { exact: true })).toHaveCount(0);
    await host.getByRole("tab", {name: "Ideensammlung"}).click();
    await host.getByRole("button", {name: /aufgedeckte Ideen aufs Board kopieren/}).click();
    await expect(page.locator(".react-flow__node-shape").filter({hasText:idea})).toHaveCount(1);
  } finally {
    await Promise.all([audienceContext.close(), anonymous.close()]);
  }
});
