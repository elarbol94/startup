import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireUserOrThrow: vi.fn(async () => ({ id: "a", name: "Alice" })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../lib/vector-store.server", () => ({ indexText: vi.fn(async () => {}), removeFromIndex: vi.fn() }));
vi.mock("@/db", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const sqlite = new Database(":memory:"); sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite); migrate(db, { migrationsFolder: "drizzle" });
  for (const id of ["a", "b", "c"]) sqlite.prepare("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt, role) VALUES (?, ?, ?, 1, 0, 0, 'member')").run(id, id, `${id}@example.com`);
  return { sqlite, db };
});
import { sqlite } from "@/db";
import { createPage } from "../actions";
import { createPresentation, restorePresentationRevision, savePresentation } from "../presentation-actions";
import { applyRoomUpdate, authorize, loadRoom, replayRoom, roomExists } from "./store";
import { documentJSON, encode, presentationJSON, patchPresentation } from "./codec";
const viewer = { id: "a", name: "Alice" };
const clone = (state: Uint8Array) => { const doc = new Y.Doc(); Y.applyUpdate(doc, state); return doc; };
async function page() { const { slug } = await createPage({ title: "Shared", parentId: null, proofingLanguage: "de-AT" }); return (sqlite.prepare("SELECT id FROM wiki_pages WHERE slug = ?").get(slug) as { id: string }).id; }
beforeEach(() => { sqlite.exec("DELETE FROM wiki_collaboration_rooms; DELETE FROM wiki_pages; DELETE FROM wiki_presentations; UPDATE user SET removedAt = NULL, banned = 0"); });
describe("durable collaboration", () => {
  it("initializes exactly once and persists three writers", async () => {
    const id = await page(); const room = loadRoom("page", id); expect(loadRoom("page", id).state).toEqual(room.state);
    for (const userId of ["a", "b", "c"]) {
      const doc = clone(room.state); const paragraph = doc.getXmlFragment("body").get(0) as Y.XmlElement;
      const text = new Y.XmlText(); paragraph.insert(0, [text]); text.insert(0, `writer-${userId}`);
      applyRoomUpdate("page", id, encode(Y.encodeStateAsUpdate(doc)), { id: userId });
    }
    const stored = loadRoom("page", id); const result = JSON.stringify(documentJSON(clone(stored.state)));
    for (const id of ["a", "b", "c"]) expect(result).toContain(`writer-${id}`);
    expect(stored.sequence).toBe(3);
    const row = sqlite.prepare("SELECT content_json FROM wiki_pages WHERE id = ?").get(id) as { content_json: string };
    expect(JSON.parse(row.content_json)).toEqual(documentJSON(clone(stored.state)));
  });
  it("acknowledges duplicate delivery without creating revisions and can replay from a compacted snapshot", async () => {
    const id = await page(); const room = loadRoom("page", id); const doc = clone(room.state);
    doc.getMap("layout").set("documentMode", true); const update = encode(Y.encodeStateAsUpdate(doc));
    const first = applyRoomUpdate("page", id, update, viewer);
    expect(applyRoomUpdate("page", id, update, viewer).sequence).toBe(first.sequence);
    sqlite.prepare("DELETE FROM wiki_collaboration_updates WHERE room = ?").run(room.key);
    const replay = replayRoom("page", id, 0)!;
    expect(replay.sequence).toBe(first.sequence); expect(replay.update).toBe(encode(first.state));
  });
  it("rejects invalid updates transactionally and denies removed users and deleted pages", async () => {
    const id = await page(); const before = loadRoom("page", id); const doc = clone(before.state);
    doc.getMap("layout").set("documentMode", "invalid");
    expect(() => applyRoomUpdate("page", id, encode(Y.encodeStateAsUpdate(doc)), viewer)).toThrow();
    expect(loadRoom("page", id)).toEqual(before);
    sqlite.prepare("UPDATE user SET removedAt = 1 WHERE id = 'b'").run();
    expect(() => authorize("page", id, { id: "b" })).toThrow();
    expect(() => authorize("page", id, viewer, "expired-session")).toThrow();
    sqlite.prepare("UPDATE wiki_pages SET deleted_at = 1 WHERE id = ?").run(id);
    expect(() => applyRoomUpdate("page", id, encode(Y.encodeStateAsUpdate(doc)), viewer)).toThrow();
  });
  it("reconnects restored detail pages, children, steps and connector endpoints in a shared room", async () => {
    const { id } = await createPresentation({ title: "Linked" });
    const box = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
    const shape = { ...box, type: "shape", content: { shape: "rect" } };
    await savePresentation({ id, elements: [
      { ...shape, id: "opener", detailId: "page" },
      { ...box, type: "frame", id: "page", content: { label: "Detail", shape: "rect", color: "" } },
      { ...shape, id: "left", parentId: "page", content: { text: "left" } },
      { ...shape, id: "right", parentId: "page", content: { text: "right" } },
      { ...shape, id: "arrow", parentId: "page", content: { shape: "arrow", connection: { fromId: "left", toId: "right", toSite: "top" } } },
    ], steps: [{ id: "stop", elementId: "page" }] });
    // The next edit snapshots the complete deck before the deletion.
    sqlite.prepare("DELETE FROM wiki_presentation_revisions WHERE presentation_id = ?").run(id);
    const doc = clone(loadRoom("presentation", id).state);
    const before = presentationJSON(doc);
    patchPresentation(doc, before, { ...before, elements: [{ ...before.elements[0], detailId: undefined }], steps: [] });
    applyRoomUpdate("presentation", id, encode(Y.encodeStateAsUpdate(doc)), viewer);
    const revision = sqlite.prepare("SELECT id FROM wiki_presentation_revisions WHERE presentation_id = ?").get(id) as { id: string };
    await restorePresentationRevision({ revisionId: revision.id });
    const { elements, steps } = presentationJSON(clone(loadRoom("presentation", id).state));
    const page = elements.find(e => e.type === "frame")!;
    expect(page.id).not.toBe("page");
    expect(elements.find(e => e.id === "opener")?.detailId).toBe(page.id);
    expect(steps[0].elementId).toBe(page.id);
    expect(steps[0].id).not.toBe("stop");
    const children = elements.filter(e => e.parentId === page.id);
    expect(children).toHaveLength(3);
    const child = (text: string) => children.find(e => e.type === "shape" && e.content.text === text)!.id;
    expect(children.find(e => e.type === "shape" && e.content.shape === "arrow")?.content)
      .toMatchObject({ connection: { fromId: child("left"), toId: child("right"), toSite: "top" } });
  });

  it("projects shared presentation changes and denies viewers access to raw state", async () => {
    const { id } = await createPresentation({ title: "Shared", templateId: "pitch" });
    const room = loadRoom("presentation", id); const doc = clone(room.state); const before = presentationJSON(doc);
    patchPresentation(doc, before, { ...before, title: "Together" });
    applyRoomUpdate("presentation", id, encode(Y.encodeStateAsUpdate(doc)), viewer);
    expect((sqlite.prepare("SELECT title FROM wiki_presentations WHERE id = ?").get(id) as { title: string }).title).toBe("Together");
    sqlite.prepare("INSERT INTO wiki_presentation_members (id, presentation_id, user_id, role) VALUES ('membership', ?, 'b', 'view')").run(id);
    expect(() => authorize("presentation", id, { id: "b" })).toThrow();
    expect(roomExists("presentation", id)).toBe(true);
    await expect(savePresentation({ id, elements: [], steps: [] })).rejects.toThrow("Reload");
  });
});

it("restores a platform document version through the live collaboration stream", async () => {
  const { installVersionJournal } = await import("@/modules/settings/version-control/journal");
  const { previewRestore, restoreVersion, listVersions } = await import("@/modules/settings/version-control/store");
  const { restoreHook } = await import("@/modules/settings/version-control/restore-hooks");
  installVersionJournal(sqlite, ["wiki_pages", "wiki_presentations"]);
  sqlite.exec("UPDATE user SET role='admin' WHERE id='a'");
  const id = await page();
  const room = loadRoom("page", id); const doc = clone(room.state);
  const paragraph = doc.getXmlFragment("body").get(0) as Y.XmlElement;
  const text = new Y.XmlText(); paragraph.insert(0, [text]); text.insert(0, "Accidental shared text");
  applyRoomUpdate("page", id, encode(Y.encodeStateAsUpdate(doc)), viewer);
  const version = listVersions(sqlite, { table: "wiki_pages" })[0];
  const preview = previewRestore(sqlite, version.id, "before");
  const sequence = loadRoom("page", id).sequence;
  restoreVersion(sqlite, { id: version.id, side: "before", token: preview.token, reason: "Undo accidental text" }, "a", restoreHook);
  const restored = loadRoom("page", id);
  expect(restored.sequence).toBeGreaterThan(sequence);
  expect(JSON.stringify(documentJSON(clone(restored.state)))).not.toContain("Accidental shared text");
  const row = sqlite.prepare("SELECT content_json FROM wiki_pages WHERE id=?").get(id) as { content_json: string };
  expect(JSON.parse(row.content_json)).toEqual(documentJSON(clone(restored.state)));
  expect(sqlite.prepare("SELECT actor_id FROM platform_restores ORDER BY id DESC LIMIT 1").get()).toEqual({ actor_id: "a" });
  doc.destroy();
});

it.each([true, false])("preserves children of a concurrently removed frame when deletion arrives first: %s", async deletionFirst => {
  const { id } = await createPresentation({ title: "Concurrent frame edits" });
  const box = { x: 120, y: 180, width: 300, height: 140, rotation: 0 };
  const frame = { ...box, type: "frame" as const, content: { label: "Frame", shape: "rect" as const, color: "" } };
  await savePresentation({ id, elements: [{ ...frame, id: "outer" }, { ...frame, id: "inner", parentId: "outer" }], steps: [] });
  const room = loadRoom("presentation", id);
  const deleting = clone(room.state), inserting = clone(room.state);
  const before = presentationJSON(deleting);
  patchPresentation(deleting, before, { ...before, elements: before.elements.filter(element => element.id !== "inner") });
  patchPresentation(inserting, before, { ...before, elements: [
    ...before.elements,
    { ...box, id: "new", type: "text", parentId: "inner", content: { text: "New text", align: "left", bold: false, color: "", fontSize: 32 } },
  ] });
  const updates = deletionFirst ? [deleting, inserting] : [inserting, deleting];
  for (const doc of updates) {
    applyRoomUpdate("presentation", id, encode(Y.encodeStateAsUpdate(doc)), viewer);
    doc.destroy();
  }
  const stored = clone(loadRoom("presentation", id).state);
  const { elements } = presentationJSON(stored);
  expect(elements.map(element => element.id)).toEqual(["outer", "new"]);
  expect(elements[1]).toMatchObject({ ...box, parentId: "outer", content: { text: "New text" } });
  stored.destroy();
});
