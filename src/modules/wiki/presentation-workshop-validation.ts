import { z } from "zod";
import { MAX_WORKSHOP_DOTS, MAX_WORKSHOP_IDEA, MAX_WORKSHOP_MESSAGE, MAX_WORKSHOP_PROMPT } from "./presentation-workshop-model";

export const workshopIdSchema = z.string().min(1).max(64);
const contributionId = z.uuid();
const roundId = workshopIdSchema;

export const workshopCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("startTimer"), seconds: z.number().int().min(1).max(3600) }),
  z.object({ action: z.literal("pauseTimer") }),
  z.object({ action: z.literal("resumeTimer") }),
  z.object({ action: z.literal("clearTimer") }),
  z.object({ action: z.literal("startRound"), afterRoundId: roundId.nullable(), prompt: z.string().trim().min(1).max(MAX_WORKSHOP_PROMPT) }),
  z.object({ action: z.literal("submitIdea"), roundId, id: contributionId, body: z.string().trim().min(1).max(MAX_WORKSHOP_IDEA) }),
  z.object({ action: z.literal("revealIdeas"), roundId }),
  z.object({ action: z.literal("openVoting"), roundId, dotLimit: z.number().int().min(1).max(MAX_WORKSHOP_DOTS) }),
  z.object({ action: z.literal("setDots"), roundId, entryId: contributionId, dots: z.number().int().min(0).max(MAX_WORKSHOP_DOTS) }),
  z.object({ action: z.literal("closeVoting"), roundId }),
  z.object({ action: z.literal("submitMessage"), id: contributionId, kind: z.enum(["question", "feedback"]), body: z.string().trim().min(1).max(MAX_WORKSHOP_MESSAGE) }),
  z.object({ action: z.literal("reviewMessage"), id: contributionId, reviewed: z.boolean() }),
]);

export type WorkshopCommand = z.infer<typeof workshopCommandSchema>;
