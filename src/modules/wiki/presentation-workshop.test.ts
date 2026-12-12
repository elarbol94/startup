import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const { readFileSync } = await import("node:fs");
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec("CREATE TABLE user (id TEXT PRIMARY KEY, name TEXT); INSERT INTO user VALUES ('owner', 'Host'), ('member', 'Member'), ('peer', 'Peer'), ('outsider', 'Outsider')");
  for (const migration of ["0051_wiki_presentations", "0052_wiki_presentation_history", "0055_redundant_nebula", "0091_presentation_workshop"]) {
    sqlite.exec(readFileSync(`drizzle/${migration}.sql`, "utf8"));
  }
  return { sqlite, db: drizzle(sqlite) };
});

import { sqlite } from "@/db";
import { PresentationAccessError } from "./presentation-access";
import { changeWorkshop, getWorkshopState, getWorkshopSummary, WorkshopConflictError } from "./presentation-workshop";
import { workshopTimerRemaining } from "./presentation-workshop-model";
import type { WorkshopCommand } from "./presentation-workshop-validation";

const owner = { id: "owner" };
const member = { id: "member" };
const peer = { id: "peer" };
const outsider = { id: "outsider" };
const deck = "test-deck";
const otherDeck = "other-deck";

function command(input: WorkshopCommand, viewer = owner, presentationId = deck) {
  return changeWorkshop(presentationId, viewer, input);
}

function startRound(presentationId = deck, afterRoundId: string | null = null) {
  command({ action: "startRound", prompt: "What should we build?", afterRoundId }, owner, presentationId);
  return getWorkshopState(presentationId, owner).activeRoundId!;
}

function submitIdea(roundId: string, body: string, viewer = member, presentationId = deck) {
  const id = randomUUID();
  command({ action: "submitIdea", roundId, body, id }, viewer, presentationId);
  return id;
}

beforeEach(() => {
  sqlite.exec("DELETE FROM wiki_presentations");
  for (const id of [deck, otherDeck]) {
    sqlite.prepare("INSERT INTO wiki_presentations (id, title, created_by, updated_by, created_at, updated_at) VALUES (?, 'Workshop', 'owner', 'owner', 1, 1)").run(id);
    sqlite.prepare("INSERT INTO wiki_presentation_access (presentation_id, restricted) VALUES (?, 1)").run(id);
    for (const person of [member, peer]) {
      sqlite.prepare("INSERT INTO wiki_presentation_members (id, presentation_id, user_id, role) VALUES (?, ?, ?, 'view')").run(randomUUID(), id, person.id);
    }
  }
});

afterEach(() => vi.restoreAllMocks());

describe("presentation workshop", () => {
  it("uses a durable shared clock with pause, resume, expiry, and access checks", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    expect(getWorkshopSummary(deck, member).timer).toBeNull();
    expect(() => command({ action: "startTimer", seconds: 60 }, member)).toThrow(PresentationAccessError);
    expect(() => getWorkshopSummary(deck, outsider)).toThrow(PresentationAccessError);
    expect(() => changeWorkshop(deck, owner, { action: "startTimer", seconds: 3601 })).toThrow();
    command({ action: "startTimer", seconds: 60 });
    expect(getWorkshopSummary(deck, member)).toEqual({ timer: { endsAt: 70_000, pausedMs: null }, serverNow: 10_000 });
    now.mockReturnValue(35_000);
    command({ action: "pauseTimer" });
    now.mockReturnValue(45_000);
    const paused = getWorkshopSummary(deck, member);
    expect(workshopTimerRemaining(paused.timer, paused.serverNow)).toBe(35_000);
    command({ action: "resumeTimer" });
    now.mockReturnValue(81_000);
    const expired = getWorkshopSummary(deck, peer);
    expect(workshopTimerRemaining(expired.timer, expired.serverNow)).toBe(0);
    expect(() => command({ action: "pauseTimer" })).toThrow(WorkshopConflictError);
    command({ action: "clearTimer" });
    expect(getWorkshopSummary(deck, member).timer).toBeNull();
  });

  it("keeps each idea private until explicit reveal and retains past rounds", () => {
    const roundId = startRound();
    const foreignRoundId = startRound(otherDeck);
    const id = submitIdea(roundId, "A private idea", member);
    command({ action: "submitIdea", roundId, body: "A private idea", id }, member);
    submitIdea(roundId, "Another private idea", peer);
    expect(getWorkshopState(deck, member).round?.ideas.map((idea) => idea.body)).toEqual(["A private idea"]);
    expect(getWorkshopState(deck, owner).round?.ideas).toEqual([]);
    expect(() => submitIdea(foreignRoundId, "Wrong deck")).toThrow(WorkshopConflictError);
    expect(() => startRound(deck, roundId)).toThrow(WorkshopConflictError);
    expect(() => command({ action: "revealIdeas", roundId }, member)).toThrow(PresentationAccessError);
    command({ action: "revealIdeas", roundId });
    expect(getWorkshopState(deck, member).round?.ideas).toEqual(expect.arrayContaining([
      { id, body: "A private idea", myDots: 0 },
      expect.objectContaining({ body: "Another private idea" }),
    ]));
    expect(() => submitIdea(roundId, "Too late")).toThrow(WorkshopConflictError);
    const next = startRound(deck, roundId);
    expect(getWorkshopState(deck, peer, roundId)).toMatchObject({
      activeRoundId: next, round: { id: roundId, phase: "revealed" },
    });
  });

  it("enforces each vote budget and publishes only aggregate results", () => {
    const roundId = startRound();
    const first = submitIdea(roundId, "First proposal");
    const second = submitIdea(roundId, "Second proposal");
    const foreignRound = startRound(otherDeck);
    const foreign = submitIdea(foreignRound, "Other presentation", member, otherDeck);
    command({ action: "revealIdeas", roundId });
    command({ action: "openVoting", roundId, dotLimit: 2 });
    const setDots = (entryId: string, dots: number, voter = member) => command({ action: "setDots", roundId, entryId, dots }, voter);
    setDots(first, 2);
    setDots(first, 2);
    expect(() => setDots(second, 1)).toThrow(WorkshopConflictError);
    expect(() => setDots(foreign, 1)).toThrow(WorkshopConflictError);
    setDots(first, 1);
    setDots(second, 1);
    setDots(second, 2, peer);
    expect(getWorkshopState(deck, owner).round?.ideas).toEqual(expect.arrayContaining([
      { id: first, body: "First proposal", myDots: 0 },
      { id: second, body: "Second proposal", myDots: 0 },
    ]));
    command({ action: "closeVoting", roundId });
    expect(getWorkshopState(deck, peer).round?.ideas).toEqual([
      { id: second, body: "Second proposal", myDots: 2, totalDots: 3 },
      { id: first, body: "First proposal", myDots: 0, totalDots: 1 },
    ]);
    expect(() => setDots(first, 0)).toThrow(WorkshopConflictError);
  });

  it("only exposes audience messages to their author and facilitators", () => {
    const id = randomUUID();
    const message = { action: "submitMessage", id, kind: "question", body: "What happens next?" } as const;
    command(message, member);
    command(message, member);
    expect(getWorkshopState(deck, member).messages).toEqual([{ id, kind: "question", body: message.body, reviewed: false, mine: true, authorName: null }]);
    expect(getWorkshopState(deck, peer).messages).toEqual([]);
    expect(getWorkshopState(otherDeck, owner).messages).toEqual([]);
    expect(getWorkshopState(deck, owner).messages).toEqual([expect.objectContaining({ authorName: "Member", mine: false })]);
    const review = { action: "reviewMessage", id, reviewed: true } as const;
    expect(() => command(review, member)).toThrow(PresentationAccessError);
    expect(() => command(review, owner, otherDeck)).toThrow(WorkshopConflictError);
    command(review);
    expect(getWorkshopState(deck, member).messages[0].reviewed).toBe(true);
    sqlite.prepare("DELETE FROM wiki_presentation_members WHERE presentation_id = ? AND user_id = ?").run(deck, member.id);
    expect(() => getWorkshopState(deck, member)).toThrow(PresentationAccessError);
    expect(() => command(message, member)).toThrow(PresentationAccessError);
  });
});
