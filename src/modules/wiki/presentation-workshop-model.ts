export type WorkshopTimer = { endsAt: number | null; pausedMs: number | null };
export type WorkshopPhase = "collecting" | "revealed" | "voting" | "results";
export type WorkshopMessageKind = "question" | "feedback";
export const MAX_WORKSHOP_PROMPT = 240;
export const MAX_WORKSHOP_IDEA = 500;
export const MAX_WORKSHOP_MESSAGE = 1500;
export const MAX_WORKSHOP_DOTS = 10;

export interface WorkshopSummary {
  timer: WorkshopTimer | null;
  serverNow: number;
}

export interface WorkshopState extends WorkshopSummary {
  canFacilitate: boolean;
  activeRoundId: string | null;
  rounds: Array<{ id: string; prompt: string }>;
  round: {
    id: string;
    prompt: string;
    phase: WorkshopPhase;
    dotLimit: number | null;
    ideas: Array<{ id: string; body: string; myDots: number; totalDots?: number }>;
  } | null;
  messages: Array<{ id: string; body: string; kind: WorkshopMessageKind; authorName: string | null; mine: boolean; reviewed: boolean }>;
}

export function workshopTimerRemaining(timer: WorkshopTimer | null, now: number) {
  if (!timer) return 0;
  if (timer.pausedMs !== null) return timer.pausedMs;
  return Math.max(0, (timer.endsAt ?? now) - now);
}
