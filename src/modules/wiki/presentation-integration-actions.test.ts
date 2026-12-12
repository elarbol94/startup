import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  requireUserOrThrow: vi.fn(),
  getSession: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-intl/server", () => ({ getLocale: async () => "en", getTranslations: async () => (key: string) => key }));
vi.mock("@/db", async () => {
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const { default: Database } = await import("better-sqlite3");
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite);
  migrate(db, { migrationsFolder: "drizzle" });
  return { db, sqlite };
});

import { db, sqlite } from "@/db";
import {
  categories, contextLinks, entries, meetingAccess, meetings, meetingProtocols, projectColumns,
  projects, taskAssignees, taskContexts, tasks, user, wikiPresentationAccess, wikiPresentations,
} from "@/db/schema";
import { getSession, requireUserOrThrow, type SessionUser } from "@/lib/auth";
import { GET as accountingRoute } from "@/app/api/wiki/presentations/[id]/integrations/accounting/route";
import { createPresentationProject, createPresentationTask, searchPresentationReferences } from "./presentation-integration-actions";

const sample = { title: "Refine the concept", description: "Confirm the scope", assigneeId: "member", dueDate: "2026-10-12" };
const operation = { presentationId: "deck", requestId: "1fa40d10-0d65-4b12-aa67-8fb809388108", sceneId: "scene" };
const actor = { id: "actor", role: "admin" } as SessionUser;
const member = { id: "member", role: "member" } as SessionUser;
const actorSession = (user: SessionUser) => ({ user }) as NonNullable<Awaited<ReturnType<typeof getSession>>>;

beforeEach(() => {
  sqlite.exec("DELETE FROM entries; DELETE FROM categories; DELETE FROM meeting_protocols; DELETE FROM meetings; DELETE FROM context_links; DELETE FROM tasks; DELETE FROM projects; DELETE FROM wiki_presentations;");
  db.insert(user).values([
    { id: "actor", name: "Actor", email: "actor@example.com", createdAt: new Date(), updatedAt: new Date() },
    { id: "member", name: "Member", email: "member@example.com", createdAt: new Date(), updatedAt: new Date() },
  ]).onConflictDoNothing().run();
  db.insert(wikiPresentations).values({ id: "deck", title: "Workspace", createdBy: "actor", updatedBy: "actor" }).run();
  db.insert(wikiPresentationAccess).values({ presentationId: "deck", restricted: true }).run();
  vi.mocked(requireUserOrThrow).mockResolvedValue(actor);
});

describe("presentation integrations", () => {
  it("creates a scheduled board task and retains the source link across retries", async () => {
    db.insert(projects).values({ id: "project", name: "Board", createdBy: actor.id }).run();
    db.insert(projectColumns).values({ id: "open", name: "Open", projectId: "project" }).run();
    const input = { ...operation, ...sample, projectId: "project" };
    const created = await createPresentationTask(input);
    expect(await createPresentationTask(input)).toEqual(created);
    expect(db.select().from(tasks).all()).toMatchObject([{ id: created.id, projectId: "project", columnId: "open", dueDate: sample.dueDate }]);
    expect(db.select().from(taskContexts).get()).toMatchObject({ taskId: created.id, route: "/wiki/presentations/deck?scene=scene" });
    expect(db.select().from(taskAssignees).get()).toMatchObject({ taskId: created.id, userId: "member" });
    expect(db.select().from(projects).where(eq(projects.id, "project")).get()?.targetEndDate).toBe(sample.dueDate);
  });

  it("commits a regular project with its tasks together and permits an idempotent retry", async () => {
    const input = { ...operation, title: "Canvas plan", description: "", managerId: "member", tasks: [sample, { ...sample, title: "Publish", assigneeId: "missing" }] };
    await expect(createPresentationProject(input)).rejects.toThrow("Assignee not found");
    expect(db.select().from(projects).all()).toEqual([]);
    expect(db.select().from(tasks).all()).toEqual([]);
    expect(db.select().from(contextLinks).all()).toEqual([]);
    input.tasks[1].assigneeId = "member";
    const project = await createPresentationProject(input);
    expect(await createPresentationProject(input)).toEqual(project);
    expect(db.select().from(tasks).all().map(row => row.title)).toEqual([sample.title, "Publish"]);
    expect(db.select().from(projectColumns).all()).toHaveLength(3);
  });

  it("checks edit access before carrying out work or looking up platform records", async () => {
    vi.mocked(requireUserOrThrow).mockResolvedValue(member);
    await expect(createPresentationTask({ ...operation, ...sample, projectId: null })).rejects.toThrow("Presentation access denied");
    await expect(searchPresentationReferences({ presentationId: "deck", kind: "meeting", query: "" })).rejects.toThrow("Presentation access denied");
  });

  it("returns only accessible meetings and approved decisions even for an administrator", async () => {
    db.insert(meetings).values([
      { id: "visible", title: "Planning", currentProtocolId: "draft", approvedProtocolId: "published", createdBy: actor.id },
      { id: "confidential", title: "Planning confidential", currentProtocolId: "hidden", approvedProtocolId: "hidden", createdBy: member.id },
    ]).run();
    db.insert(meetingAccess).values({ meetingId: "visible", userId: actor.id, role: "host" }).run();
    db.insert(meetingProtocols).values([
      ["visible", "published", 1, "Publish the plan"],
      ["visible", "draft", 2, "Unapproved draft"],
      ["confidential", "hidden", 1, "Confidential decision"],
    ].map(([meetingId, id, version, text]) => ({
      meetingId: String(meetingId), id: String(id), version: Number(version), source: "manual" as const,
      content: JSON.stringify({ decisions: [{ key: "first", text }] }),
    }))).run();
    expect(await searchPresentationReferences({ presentationId: "deck", kind: "meeting", query: "Plan" }))
      .toEqual([{ href: "/meetings/visible", title: "Planning" }]);
    expect(await searchPresentationReferences({ presentationId: "deck", kind: "decision", query: "" }))
      .toEqual([{ href: "/meetings/visible?decision=first", title: "Publish the plan", context: "Planning" }]);
  });

  it("exposes finalized accounting aggregates only through the private refreshed response", async () => {
    db.insert(categories).values({ id: "consulting", name: "Consulting", kind: "income" }).run();
    const entry = {
      kind: "income" as const, date: "2026-01-21", description: "Private narrative", categoryId: "consulting",
      grossAmountCents: 12345, vatRate: 0, vatAmountCents: 0, netAmountCents: 12345, createdBy: actor.id,
    };
    db.insert(entries).values([entry, { ...entry, status: "draft" }]).run();
    const request = new Request("http://local/api?year=2026&metric=income");
    const context = { params: Promise.resolve({ id: "deck" }) };
    vi.mocked(getSession).mockResolvedValue(null);
    expect((await accountingRoute(request, context)).status).toBe(401);
    vi.mocked(getSession).mockResolvedValue(actorSession(member));
    expect((await accountingRoute(request, context)).status).toBe(404);
    db.update(wikiPresentationAccess).set({ restricted: false }).run();
    expect((await accountingRoute(request, context)).status).toBe(403);
    vi.mocked(getSession).mockResolvedValue(actorSession(actor));
    const first = await accountingRoute(request, context);
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    const result = await first.json();
    expect(result.data).toHaveLength(12);
    expect(result.data[0]).toEqual({ label: "Jan", value: 123.45 });
    expect(JSON.stringify(result)).not.toContain("Private narrative");
    db.insert(entries).values(entry).run();
    const refreshed = await accountingRoute(request, context);
    expect((await refreshed.json()).data[0].value).toBe(246.9);
  });
});
