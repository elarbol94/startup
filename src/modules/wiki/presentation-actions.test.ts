import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ requireUserOrThrow: vi.fn(async () => ({ id: "author", name: "Author" })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/files", () => ({ deleteAttachmentsFor: vi.fn(), getAttachment: vi.fn() }));
vi.mock("@/db", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const { readFileSync } = await import("node:fs");
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec("CREATE TABLE user (id TEXT PRIMARY KEY, name TEXT, removedAt INTEGER); INSERT INTO user (id, name) VALUES ('author', 'Author')");
  for (const file of ["0051_wiki_presentations.sql", "0052_wiki_presentation_history.sql", "0055_redundant_nebula.sql", "0060_live_collaboration.sql", "0091_presentation_workshop.sql"]) {
    sqlite.exec(readFileSync(`drizzle/${file}`, "utf8"));
  }
  sqlite.exec("CREATE TABLE wiki_pages (id TEXT PRIMARY KEY, title TEXT NOT NULL, slug TEXT NOT NULL, content_json TEXT NOT NULL, document_engine TEXT NOT NULL DEFAULT 'tiptap', deleted_at INTEGER)");
  return { sqlite, db: drizzle(sqlite) };
});

import { createHash } from "node:crypto";
import { namePresentationVersion, publishSelection } from "./presentation-workspace-actions";
import { selectionSnapshot } from "./lib/presentation-selection-share";
import { sqlite } from "@/db";
import { acquirePresentationEditLease, createPresentation, releasePresentationEditLease, renamePresentation, restorePresentationRevision, savePresentation } from "./presentation-actions";
import { requireUserOrThrow } from "@/lib/auth";
import { getAttachment } from "@/lib/files";
import { changePresentationStudio } from "./presentation-studio";
import { presentationIdForToken, presentationRole } from "./presentation-access";
import { getPresentation, listPresentationOverview } from "./presentation-queries";
import { publicPresentation, renderPresentationHtml } from "./presentation-delivery";
import { deletePresentations } from "./presentation-bulk-actions";

const sessionId = "editor-session-one";
const record = (id: string) => sqlite.prepare("SELECT * FROM wiki_presentations WHERE id = ?").get(id) as {
  title: string; updated_at: number; elements_json: string;
};
const revisions = (id: string) => sqlite.prepare("SELECT * FROM wiki_presentation_revisions WHERE presentation_id = ? ORDER BY created_at DESC").all(id) as {
  id: string; title: string; elements_json: string;
}[];

beforeEach(() => {
  sqlite.exec("DELETE FROM wiki_presentations; INSERT OR IGNORE INTO user (id, name) VALUES ('other', 'Other')");
  vi.mocked(requireUserOrThrow).mockResolvedValue({ id: "author", name: "Author" } as Awaited<ReturnType<typeof requireUserOrThrow>>);
});

describe("presentation saves and history", () => {
  it("saves the title and canvas together and snapshots their previous values", async () => {
    const { id } = await createPresentation({ title: "Original", templateId: "pitch" });
    const previous = record(id);
    await acquirePresentationEditLease({ id, sessionId });
    const result = await savePresentation({ id, sessionId, elements: [], steps: [], title: "Renamed", expectedUpdatedAt: previous.updated_at });
    expect(result).toMatchObject({ locked: false, conflict: false });
    expect(record(id).title).toBe("Renamed");
    expect(record(id).updated_at).toBeGreaterThan(previous.updated_at);
    expect(revisions(id)[0]).toMatchObject({ title: "Original", elements_json: previous.elements_json });
  });

  it("keeps an untitled deck's name out of its template slides", async () => {
    const { id } = await createPresentation({ title: "Ohne Titel", untitled: true, templateId: "pitch" });
    expect(record(id).title).toBe("Ohne Titel");
    expect(record(id).elements_json).not.toContain("Ohne Titel");
    expect(record(id).elements_json).toContain("[Titel]");
  });

  it("rejects an older canvas even after its tab obtains the lease again", async () => {
    const { id } = await createPresentation({ title: "Original" });
    const previous = record(id);
    const first = await savePresentation({ id, elements: [], steps: [], title: "Latest", expectedUpdatedAt: previous.updated_at });
    expect(first).toMatchObject({ conflict: false });
    await acquirePresentationEditLease({ id, sessionId });
    const stale = await savePresentation({ id, sessionId, elements: [], steps: [], title: "Stale", expectedUpdatedAt: previous.updated_at });
    expect(stale).toMatchObject({ conflict: true });
    expect(record(id).title).toBe("Latest");
  });

  it("does not bypass an active lease by omitting the session", async () => {
    const { id } = await createPresentation({ title: "Original" });
    await acquirePresentationEditLease({ id, sessionId });
    expect(await savePresentation({ id, elements: [], steps: [] })).toMatchObject({ locked: true });
    await expect(renamePresentation({ id, title: "Unwanted" })).rejects.toThrow("locked");
    expect(record(id).title).toBe("Original");
  });

  it("restores all canvas values and retains the replaced state as a recoverable revision", async () => {
    const { id } = await createPresentation({ title: "Original", templateId: "pitch" });
    await acquirePresentationEditLease({ id, sessionId });
    await savePresentation({ id, sessionId, title: "Changed", elements: [], steps: [], background: "#123456" });
    const revision = revisions(id)[0];
    const result = await restorePresentationRevision({ revisionId: revision.id, sessionId, expectedUpdatedAt: record(id).updated_at });
    expect(result.snapshot.title).toBe("Original");
    expect(result.snapshot.elements.length).toBeGreaterThan(0);
    expect(result.snapshot.background).toBe("");
    expect(record(id).title).toBe("Original");
    expect(revisions(id).some((entry) => entry.title === "Changed")).toBe(true);
  });

  it("refuses a restore from a tab that lost its lease or has an outdated version", async () => {
    const { id } = await createPresentation({ title: "Original" });
    await acquirePresentationEditLease({ id, sessionId });
    await savePresentation({ id, sessionId, title: "Changed", elements: [], steps: [] });
    const revisionId = revisions(id)[0].id;
    await expect(restorePresentationRevision({ revisionId })).rejects.toThrow("locked");
    await expect(restorePresentationRevision({ revisionId, sessionId, expectedUpdatedAt: 0 })).rejects.toThrow("changed");
    await releasePresentationEditLease({ id, sessionId });
    expect(record(id).title).toBe("Changed");
  });
});

describe("presentation studio access and collaboration", () => {
  it("enforces restricted viewer and commenter permissions on reads and writes", async () => {
    const { id } = await createPresentation({ title: "Private" });
    await changePresentationStudio(id, { action: "access", restricted: true, coediting: false });
    expect(getPresentation(id, { id: "other" })).toBeNull();
    await changePresentationStudio(id, { action: "member", userId: "other", role: "view" });
    expect(presentationRole(id, { id: "other" })).toBe("view");
    vi.mocked(requireUserOrThrow).mockResolvedValue({ id: "other", name: "Other" } as Awaited<ReturnType<typeof requireUserOrThrow>>);
    await expect(savePresentation({ id, elements: [], steps: [] })).rejects.toThrow("access denied");
    await expect(changePresentationStudio(id, { action: "public", enabled: true })).rejects.toThrow("access denied");
    await expect(changePresentationStudio(id, { action: "comment", body: "Unwanted" })).rejects.toThrow("access denied");
    expect(getPresentation(id, { id: "other" })?.title).toBe("Private");
  });

  it("freezes an explicitly reviewed selection, rejects stale content, and rotates back to full sharing", async () => {
    const { id } = await createPresentation({ title: "Hidden title", templateId: "pitch" });
    const deck = getPresentation(id, {id:"author"})!;
    const item = deck.elements.find(e => e.type === "text")!;
    const ids = [item.id];
    const expected = selectionSnapshot(deck, ids, "Ideas")!;
    expect(expected.elements).toHaveLength(1);
    expect(expected.elements[0].parentId).toBeUndefined();
    expect(expected.steps.every(s => !s.notes && s.elementId === item.id)).toBe(true);
    const digest = createHash("sha256").update(JSON.stringify(expected)).digest("hex");
    expect(await publishSelection(id, ids, "Ideas", "wrong")).toBeNull();
    const token = (await publishSelection(id, ids, "Ideas", digest))!;
    expect(publicPresentation(token)).toEqual(expected);
    await namePresentationVersion(id, "Before review");
    expect(revisions(id)[0]).toMatchObject({label:"Before review"});
    await savePresentation({ id, elements: [], steps: [] });
    expect(publicPresentation(token)).toEqual(expected);
    expect(await publishSelection(id, ids, "Ideas", digest)).toBeNull();
    const result = await changePresentationStudio(id, {action:"public",enabled:true});
    expect(publicPresentation(token)).toBeNull();
    expect(publicPresentation("token" in result ? result.token! : "")?.elements).toEqual([]);
    vi.mocked(requireUserOrThrow).mockResolvedValue({ id:"other" } as Awaited<ReturnType<typeof requireUserOrThrow>>);
    await expect(publishSelection(id, ids, "Ideas", digest)).rejects.toThrow("access denied");
  });

  it("creates revocable public links and does not serialize speaker notes", async () => {
    const { id } = await createPresentation({ title: "Shared", templateId: "pitch" });
    const source = getPresentation(id, { id: "author" })!;
    await savePresentation({ ...source, steps: source.steps.map((step) => ({ ...step, notes: "PRIVATE_SPEAKER_NOTES" })) });
    const result = await changePresentationStudio(id, { action: "public", enabled: true });
    const token = "token" in result ? result.token! : "";
    expect(presentationIdForToken(token)).toBe(id);
    const publicCopy = publicPresentation(token)!;
    expect(JSON.stringify(publicCopy)).not.toContain("PRIVATE_SPEAKER_NOTES");
    const html = renderPresentationHtml(publicCopy, (id) => `/media/${id}`, { previous: "Previous", next: "Next", overview: "Overview", play: "Play", pause: "Pause", fullscreen: "Fullscreen", noSteps: "Empty" }, "en");
    expect(html).toContain("presentation-data"); expect(html).not.toContain("PRIVATE_SPEAKER_NOTES"); expect(html).not.toContain("/_next/");
    await changePresentationStudio(id, { action: "public", enabled: false });
    expect(publicPresentation(token)).toBeNull();
  });

  it("merges simultaneous independent edits but preserves competing edits as conflicts", async () => {
    const { id } = await createPresentation({ title: "Original", templateId: "pitch" });
    await changePresentationStudio(id, { action: "access", restricted: false, coediting: true });
    const base = getPresentation(id, { id: "author" })!;
    const first = await savePresentation({ ...base, title: "New title", expectedUpdatedAt: base.updatedAt, base });
    expect(first).toMatchObject({ conflict: false });
    const second = await savePresentation({ ...base, background: "#123456", expectedUpdatedAt: base.updatedAt, base });
    expect(second).toMatchObject({ conflict: false });
    expect(getPresentation(id, { id: "author" })).toMatchObject({ title: "New title", background: "#123456" });
    const conflicting = await savePresentation({ ...base, title: "Competing title", expectedUpdatedAt: base.updatedAt, base });
    expect(conflicting).toMatchObject({ conflict: true, conflicts: ["title"] });
    expect(getPresentation(id, { id: "author" })?.title).toBe("New title");
    expect(await savePresentation({ ...base })).toMatchObject({ conflict: true });
  });

  it("comments are attached to objects and notes updates preserve the rest of the document", async () => {
    const { id } = await createPresentation({ title: "Notes", templateId: "pitch" });
    const source = getPresentation(id, { id: "author" })!;
    await changePresentationStudio(id, { action: "comment", elementId: source.elements[0].id, body: "Please clarify" });
    expect(sqlite.prepare("SELECT body FROM wiki_presentation_comments WHERE presentation_id = ?").get(id)).toEqual({ body: "Please clarify" });
    await changePresentationStudio(id, { action: "notes", stepId: source.steps[0].id, previous: source.steps[0].notes ?? "", notes: "Presenter revision" });
    const current = getPresentation(id, { id: "author" })!;
    expect(current.elements).toEqual(source.elements); expect(current.steps[0].notes).toBe("Presenter revision");
    expect(revisions(id)).toHaveLength(1);
    expect(await changePresentationStudio(id, { action: "notes", stepId: source.steps[0].id, previous: "", notes: "Stale overwrite" })).toMatchObject({ conflict: true });
  });

  it("rejects new media references from another presentation", async () => {
    const { id } = await createPresentation({ title: "Destination" });
    const image = { id: "image", type: "image", x: 0, y: 0, width: 200, height: 200, rotation: 0, content: { attachmentId: "private", alt: "" } };
    vi.mocked(getAttachment).mockReturnValue({ entityType: "wikiPresentation", entityId: "another-deck", mimeType: "image/png" } as NonNullable<ReturnType<typeof getAttachment>>);
    await expect(savePresentation({ id, elements: [image], steps: [] })).rejects.toThrow("media unavailable");
    vi.mocked(getAttachment).mockReturnValue({ entityType: "wikiPresentation", entityId: id, mimeType: "image/png" } as NonNullable<ReturnType<typeof getAttachment>>);
    expect(await savePresentation({ id, elements: [image], steps: [] })).toMatchObject({ conflict: false });
  });

  it("renders formatted lists and does not draw non-positive pie slices", async () => {
    const { id } = await createPresentation({ title: "Content" });
    const source = getPresentation(id, { id: "author" })!;
    source.elements = [
      { id: "text", type: "text", x: 0, y: 0, width: 300, height: 150, rotation: 0, content: { text: "Bold\nPlain", runs: [{ text: "Bold", bold: true }, { text: "\nPlain" }], list: "bullet", fontSize: 24, bold: false, align: "left", color: "" } },
      { id: "pie", type: "chart", x: 0, y: 200, width: 300, height: 200, rotation: 0, content: { kind: "pie", title: "Empty", data: [{ label: "Zero", value: 0 }, { label: "Negative", value: -10 }], color: "#6366f1" } },
    ];
    const html = renderPresentationHtml(source, (id) => `/media/${id}`, { previous: "Previous", next: "Next", overview: "Overview", play: "Play", pause: "Pause", fullscreen: "Fullscreen", noSteps: "Empty" }, "en");
    expect(html).toContain('font-weight:700'); expect(html).toMatch(/>•<\/span>/);
    expect(html).not.toContain('<path'); expect(html).toContain('Negative');
  });

  it("includes clickable detail stops in delivery even when they are absent from the tour", async () => {
    const { id } = await createPresentation({ title: "Off-path details" });
    const source = getPresentation(id, { id: "author" })!;
    const frame = { type: "frame" as const, x: 0, width: 960, height: 540, rotation: 0, content: { label: "", shape: "rect" as const, color: "" } };
    source.elements = [
      { ...frame, id: "overview", y: 0 },
      { ...frame, id: "opener", y: 10, parentId: "overview", detailId: "detail" },
      { ...frame, id: "detail", y: 100_000, detailId: "nested" },
      { ...frame, id: "nested", y: 110_000 },
    ];
    source.steps = [{ id: "overview-step", elementId: "overview" }, { id: "detail-step", elementId: "detail" }];
    const delivery = () => {
      const html = renderPresentationHtml(source, () => "", { previous: "Previous", next: "Next", overview: "Overview", play: "Play", pause: "Pause", fullscreen: "Fullscreen", noSteps: "Empty" }, "en");
      return JSON.parse(/<script id="presentation-data" type="application\/json">(.*?)<\/script>/.exec(html)![1]);
    };
    const payload = delivery();
    expect(payload.tour).toEqual([0]);
    expect(payload.states.map((state: { scene: string }) => state.scene)).toEqual(["", "detail", "nested"]);
    expect(payload.targets).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "opener", stop: -1, detail: 1 }),
      expect.objectContaining({ id: "detail", stop: 1, detail: 2 }),
    ]));
    source.steps = [];
    source.elements.push({ ...frame, id: "another", x: 2000, y: 0 });
    expect(delivery().states[0].bounds).toEqual({ x: 0, y: 0, width: 2960, height: 550 });
  });
});


describe("template palette creation", () => {
  it("persists exactly the palette shown by the localized preview", async () => {
    const { localizedPresentationTemplate, presentationTemplates } = await import("./lib/presentation-templates");
    for (const templateId of ["topicmap", "pitch"] as const) {
      const preview = localizedPresentationTemplate(presentationTemplates[templateId], "de", "Farben", "plum");
      const { id } = await createPresentation({ title: "Farben", templateId, locale: "de", paletteId: "plum" });
      expect(JSON.parse(record(id).elements_json)).toEqual(preview.elements);
    }
  });
  it("rejects an unknown palette before inserting a presentation", async () => {
    await expect(createPresentation({ title: "Invalid", templateId: "topicmap", paletteId: "unknown" })).rejects.toThrow();
    expect(sqlite.prepare("SELECT count(*) AS count FROM wiki_presentations").get()).toEqual({ count: 0 });
  });
});

describe("presentation comment management", () => {
  it("edits and deletes own comments, rejects empty bodies and comments from another presentation", async () => {
    const { id } = await createPresentation({ title: "Comments" });
    const other = await createPresentation({ title: "Other" });
    await changePresentationStudio(id, { action: "comment", body: "Original" });
    const comment = sqlite.prepare("SELECT id FROM wiki_presentation_comments WHERE presentation_id = ?").get(id) as { id: string };
    await expect(changePresentationStudio(id, { action: "editComment", commentId: comment.id, body: " " })).rejects.toThrow();
    await expect(changePresentationStudio(other.id, { action: "deleteComment", commentId: comment.id })).rejects.toThrow();
    await changePresentationStudio(id, { action: "editComment", commentId: comment.id, body: " Updated " });
    expect(sqlite.prepare("SELECT body FROM wiki_presentation_comments WHERE id = ?").get(comment.id)).toEqual({ body: "Updated" });
    await changePresentationStudio(id, { action: "deleteComment", commentId: comment.id });
    expect(sqlite.prepare("SELECT id FROM wiki_presentation_comments WHERE id = ?").get(comment.id)).toBeUndefined();
  });

  it("allows commenters to manage their own feedback, protects other authors and rechecks downgraded access", async () => {
    const { id } = await createPresentation({ title: "Comments" });
    await changePresentationStudio(id, { action: "comment", body: "Author feedback" });
    const authorComment = sqlite.prepare("SELECT id FROM wiki_presentation_comments WHERE presentation_id = ?").get(id) as { id: string };
    await changePresentationStudio(id, { action: "member", userId: "other", role: "comment" });
    vi.mocked(requireUserOrThrow).mockResolvedValue({ id: "other", name: "Other" } as Awaited<ReturnType<typeof requireUserOrThrow>>);
    for (const action of ["editComment", "deleteComment"]) {
      await expect(changePresentationStudio(id, { action, commentId: authorComment.id, body: "Overwrite" })).rejects.toThrow();
    }
    await changePresentationStudio(id, { action: "comment", body: "Own feedback" });
    const own = sqlite.prepare("SELECT id FROM wiki_presentation_comments WHERE author_id = 'other'").get() as { id: string };
    await changePresentationStudio(id, { action: "editComment", commentId: own.id, body: "Own edit" });
    sqlite.prepare("UPDATE wiki_presentation_members SET role = 'view' WHERE presentation_id = ? AND user_id = 'other'").run(id);
    await expect(changePresentationStudio(id, { action: "deleteComment", commentId: own.id })).rejects.toThrow();
    expect(sqlite.prepare("SELECT body FROM wiki_presentation_comments WHERE id = ?").get(own.id)).toEqual({ body: "Own edit" });
  });
});

it("keeps restricted presentation metadata out of the overview until access is granted", async () => {
  const { id } = await createPresentation({ title: "Restricted overview entry" });
  await changePresentationStudio(id, { action: "access", restricted: true, coediting: false });
  expect(listPresentationOverview({ id: "other" })).toEqual([]);
  expect(listPresentationOverview({ id: "author" }).map(row => row.id)).toEqual([id]);
  await changePresentationStudio(id, { action: "member", userId: "other", role: "view" });
  const [row] = listPresentationOverview({ id: "other" });
  expect(row.title).toBe("Restricted overview entry");
  expect(row).not.toHaveProperty("elementsJson");
  expect(row).not.toHaveProperty("pathJson");
});

describe("bulk presentation delete", () => {
  it("deletes owned presentations and skips others", async () => {
    const mine = (await createPresentation({ title: "Mine" })).id;
    vi.mocked(requireUserOrThrow).mockResolvedValue({ id: "other", name: "Other" } as Awaited<ReturnType<typeof requireUserOrThrow>>);
    const theirs = (await createPresentation({ title: "Theirs" })).id;
    vi.mocked(requireUserOrThrow).mockResolvedValue({ id: "author", name: "Author" } as Awaited<ReturnType<typeof requireUserOrThrow>>);
    const outcome = await deletePresentations({ ids: [mine, theirs, "missing"] });
    expect(outcome.succeededIds).toEqual([mine]);
    expect(outcome.skipped).toEqual([{ id: theirs, reason: "forbidden" }, { id: "missing", reason: "notFound" }]);
    expect(record(mine)).toBeUndefined();
    expect(record(theirs)).toBeDefined();
  });
});
