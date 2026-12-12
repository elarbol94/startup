import "server-only";

import { and, desc, eq, isNull, ne, sum } from "drizzle-orm";
import { db } from "@/db";
import { user } from "@/db/core-schema";
import { requirePresentationAccess } from "./presentation-access";
import { workshopTimerRemaining, type WorkshopState, type WorkshopSummary, type WorkshopTimer } from "./presentation-workshop-model";
import {
  wikiPresentationWorkshopEntries as entries,
  wikiPresentationWorkshopRounds as rounds,
  wikiPresentationWorkshopTimers as timers,
  wikiPresentationWorkshopVotes as votes,
} from "./presentation-workshop-schema";
import { workshopCommandSchema, type WorkshopCommand } from "./presentation-workshop-validation";

type Viewer = { id: string; role?: string | null };
type Round = typeof rounds.$inferSelect;

export class WorkshopConflictError extends Error {
  constructor() { super("Workshop activity changed"); }
}

function getTimer(presentationId: string): WorkshopTimer | null {
  return db.select({ endsAt: timers.endsAt, pausedMs: timers.pausedMs }).from(timers)
    .where(eq(timers.presentationId, presentationId)).get() ?? null;
}

function currentRound(presentationId: string) {
  return db.select().from(rounds).where(eq(rounds.presentationId, presentationId))
    .orderBy(desc(rounds.createdAt)).get() ?? null;
}

export function getWorkshopSummary(presentationId: string, viewer: Viewer): WorkshopSummary {
  requirePresentationAccess(presentationId, viewer);
  return { timer: getTimer(presentationId), serverNow: Date.now() };
}

function getRoundIdeas(round: Round, viewer: Viewer) {
  // Hidden ideas are restricted at the SQL boundary for every viewer, including the facilitator.
  const ideas = db.select({ id: entries.id, body: entries.body }).from(entries)
    .where(and(eq(entries.roundId, round.id), round.phase === "collecting" ? eq(entries.authorId, viewer.id) : undefined))
    .orderBy(entries.createdAt, entries.id).all();
  const ownDots = round.dotLimit === null ? [] : db.select({ entryId: votes.entryId, dots: votes.dots })
    .from(votes).where(and(eq(votes.roundId, round.id), eq(votes.voterId, viewer.id))).all();
  const personal = new Map(ownDots.map((row) => [row.entryId, row.dots]));
  const totals = round.phase === "results" ? new Map(
    db.select({ entryId: votes.entryId, dots: sum(votes.dots) }).from(votes)
      .where(eq(votes.roundId, round.id)).groupBy(votes.entryId).all()
      .map((row) => [row.entryId, Number(row.dots)]),
  ) : null;
  const result = ideas.map((idea) => ({
    ...idea,
    myDots: personal.get(idea.id) ?? 0,
    ...(totals ? { totalDots: totals.get(idea.id) ?? 0 } : {}),
  }));
  return totals ? result.sort((a, b) => (b.totalDots ?? 0) - (a.totalDots ?? 0)) : result;
}

export function getWorkshopState(presentationId: string, viewer: Viewer, selectedRoundId?: string): WorkshopState {
  return db.transaction(() => {
    const role = requirePresentationAccess(presentationId, viewer);
    const canFacilitate = role === "edit" || role === "owner";
    const history = db.select().from(rounds).where(eq(rounds.presentationId, presentationId)).orderBy(desc(rounds.createdAt)).all();
    const current = history[0] ?? null;
    const round = history.find((item) => item.id === selectedRoundId) ?? current;
    const messages = db.select({ id: entries.id, body: entries.body, kind: entries.kind, authorName: user.name, authorId: entries.authorId, reviewed: entries.reviewed })
      .from(entries).innerJoin(user, eq(entries.authorId, user.id))
      .where(and(eq(entries.presentationId, presentationId), isNull(entries.roundId), canFacilitate ? undefined : eq(entries.authorId, viewer.id)))
      .orderBy(desc(entries.createdAt), entries.id).all();
    return {
      canFacilitate,
      timer: getTimer(presentationId),
      serverNow: Date.now(),
      activeRoundId: current?.id ?? null,
      rounds: history.map(({ id, prompt }) => ({ id, prompt })),
      round: round ? { id: round.id, prompt: round.prompt, phase: round.phase, dotLimit: round.dotLimit, ideas: getRoundIdeas(round, viewer) } : null,
      messages: messages.flatMap(({ kind, authorName, authorId, ...item }) => kind === "idea" ? [] : [{
        ...item, kind, authorName: canFacilitate ? authorName : null, mine: authorId === viewer.id,
      }]),
    };
  });
}

function storeTimer(presentationId: string, timer: WorkshopTimer) {
  db.insert(timers).values({ presentationId, ...timer })
    .onConflictDoUpdate({ target: timers.presentationId, set: timer }).run();
}

function changeTimer(presentationId: string, command: Extract<WorkshopCommand, { action: "startTimer" | "pauseTimer" | "resumeTimer" | "clearTimer" }>, now: number) {
  switch (command.action) {
    case "startTimer":
      storeTimer(presentationId, { endsAt: now + command.seconds * 1000, pausedMs: null });
      break;
    case "clearTimer":
      db.delete(timers).where(eq(timers.presentationId, presentationId)).run();
      break;
    case "pauseTimer": {
      const timer = getTimer(presentationId);
      if (timer?.endsAt == null || timer.endsAt <= now) throw new WorkshopConflictError();
      storeTimer(presentationId, { endsAt: null, pausedMs: workshopTimerRemaining(timer, now) });
      break;
    }
    case "resumeTimer": {
      const timer = getTimer(presentationId);
      if (timer?.pausedMs == null) throw new WorkshopConflictError();
      storeTimer(presentationId, { endsAt: now + timer.pausedMs, pausedMs: null });
      break;
    }
  }
}

function isDuplicateEntry(entry: typeof entries.$inferInsert) {
  const existing = db.select().from(entries).where(eq(entries.id, entry.id)).get();
  if (!existing) return false;
  if (existing.presentationId !== entry.presentationId || existing.authorId !== entry.authorId
    || existing.kind !== entry.kind || existing.roundId !== (entry.roundId ?? null) || existing.body !== entry.body) {
    throw new WorkshopConflictError();
  }
  return true;
}

function saveMessage(presentationId: string, viewer: Viewer, command: Extract<WorkshopCommand, { action: "submitMessage" }>, now: number) {
  const entry = { id: command.id, presentationId, authorId: viewer.id, kind: command.kind, body: command.body, createdAt: now };
  if (isDuplicateEntry(entry)) return;
  db.insert(entries).values(entry).run();
}

function saveIdea(presentationId: string, viewer: Viewer, command: Extract<WorkshopCommand, { action: "submitIdea" }>, now: number) {
  const entry = { id: command.id, presentationId, roundId: command.roundId, authorId: viewer.id, kind: "idea" as const, body: command.body, createdAt: now };
  if (isDuplicateEntry(entry)) return;
  const active = currentRound(presentationId);
  if (active?.id !== command.roundId || active.phase !== "collecting") throw new WorkshopConflictError();
  db.insert(entries).values(entry).run();
}

function saveDots(presentationId: string, viewer: Viewer, command: Extract<WorkshopCommand, { action: "setDots" }>) {
  const active = currentRound(presentationId);
  if (active?.id !== command.roundId || active.phase !== "voting") throw new WorkshopConflictError();
  const idea = db.select({ id: entries.id }).from(entries).where(and(eq(entries.id, command.entryId), eq(entries.roundId, active.id))).get();
  if (!idea) throw new WorkshopConflictError();
  const remaining = db.select({ dots: sum(votes.dots) }).from(votes).where(and(
    eq(votes.roundId, active.id), eq(votes.voterId, viewer.id), ne(votes.entryId, idea.id),
  )).get();
  if (Number(remaining?.dots ?? 0) + command.dots > (active.dotLimit ?? 0)) throw new WorkshopConflictError();
  if (command.dots === 0) {
    db.delete(votes).where(and(eq(votes.roundId, active.id), eq(votes.voterId, viewer.id), eq(votes.entryId, idea.id))).run();
    return;
  }
  db.insert(votes).values({ roundId: active.id, entryId: idea.id, voterId: viewer.id, dots: command.dots })
    .onConflictDoUpdate({ target: [votes.roundId, votes.voterId, votes.entryId], set: { dots: command.dots } }).run();
}

function startRound(presentationId: string, command: Extract<WorkshopCommand, { action: "startRound" }>, now: number) {
  const active = currentRound(presentationId);
  if ((active?.id ?? null) !== command.afterRoundId || active?.phase === "collecting" || active?.phase === "voting") {
    throw new WorkshopConflictError();
  }
  db.insert(rounds).values({ presentationId, prompt: command.prompt, phase: "collecting", createdAt: Math.max(now, (active?.createdAt ?? 0) + 1) }).run();
}

function advanceRound(presentationId: string, command: Extract<WorkshopCommand, { action: "revealIdeas" | "openVoting" | "closeVoting" }>) {
  const active = currentRound(presentationId);
  if (active?.id !== command.roundId) throw new WorkshopConflictError();
  if (command.action === "revealIdeas" && active.phase === "collecting") {
    db.update(rounds).set({ phase: "revealed" }).where(eq(rounds.id, active.id)).run();
    return;
  }
  if (command.action === "openVoting" && active.phase === "revealed") {
    const firstIdea = db.select({ id: entries.id }).from(entries).where(eq(entries.roundId, active.id)).get();
    if (!firstIdea) throw new WorkshopConflictError();
    db.update(rounds).set({ phase: "voting", dotLimit: command.dotLimit }).where(eq(rounds.id, active.id)).run();
    return;
  }
  if (command.action === "closeVoting" && active.phase === "voting") {
    db.update(rounds).set({ phase: "results" }).where(eq(rounds.id, active.id)).run();
    return;
  }
  throw new WorkshopConflictError();
}

export function changeWorkshop(presentationId: string, viewer: Viewer, input: unknown) {
  const command = workshopCommandSchema.parse(input);
  db.transaction(() => {
    const participant = command.action === "submitIdea" || command.action === "submitMessage" || command.action === "setDots";
    requirePresentationAccess(presentationId, viewer, participant ? "view" : "edit");
    const now = Date.now();
    switch (command.action) {
      case "startTimer": case "pauseTimer": case "resumeTimer": case "clearTimer":
        return changeTimer(presentationId, command, now);
      case "startRound":
        return startRound(presentationId, command, now);
      case "submitIdea":
        return saveIdea(presentationId, viewer, command, now);
      case "revealIdeas": case "openVoting": case "closeVoting":
        return advanceRound(presentationId, command);
      case "setDots":
        return saveDots(presentationId, viewer, command);
      case "submitMessage":
        return saveMessage(presentationId, viewer, command, now);
      case "reviewMessage": {
        const change = db.update(entries).set({ reviewed: command.reviewed }).where(and(
          eq(entries.presentationId, presentationId), eq(entries.id, command.id), isNull(entries.roundId),
        )).run();
        if (!change.changes) throw new WorkshopConflictError();
      }
    }
  }, { behavior: "immediate" });
}
