"use server";

import { createHash } from "node:crypto";
import { z } from "zod";
import { requireUserOrThrow } from "@/lib/auth";
import { requirePresentationAccess } from "./presentation-access";
import { assistantRequestSchema } from "./lib/presentation-assistant-model";
import { presentationAiIsAvailable, requestPresentationAi } from "./presentation-assistant-provider";

const idSchema = z.string().min(1).max(64);
const remoteRequestSchema = z.object({ presentationId: idSchema, consent: z.literal(true), request: assistantRequestSchema });

export async function checkPresentationAssistant(presentationId: string) {
  const user = await requireUserOrThrow();
  requirePresentationAccess(idSchema.parse(presentationId), user, "edit");
  return presentationAiIsAvailable();
}

export async function generatePresentationAssistant(input: z.input<typeof remoteRequestSchema>) {
  const user = await requireUserOrThrow();
  const data = remoteRequestSchema.parse(input);
  requirePresentationAccess(data.presentationId, user, "edit");
  if (!presentationAiIsAvailable()) return { status: "unavailable" as const };
  const safetyId = createHash("sha256").update(`presentation-assistant:${user.id}`).digest("hex");
  const draft = await requestPresentationAi(data.request, safetyId);
  return draft ? { status: "ok" as const, draft } : { status: "failed" as const };
}
