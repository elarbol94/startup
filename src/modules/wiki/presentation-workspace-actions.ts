"use server";

import { randomBytes, createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { wikiPresentationAccess, wikiPresentationRevisions, wikiPresentations } from "@/db/schema";
import { requireUserOrThrow } from "@/lib/auth";
import { presentationTokenHash, requirePresentationAccess } from "./presentation-access";
import { getPresentation } from "./presentation-queries";
import { selectionSnapshot } from "./lib/presentation-selection-share";

const idSchema = z.string().min(1).max(64);

export async function namePresentationVersion(id: string, label: string) {
  const viewer = await requireUserOrThrow();
  requirePresentationAccess(idSchema.parse(id), viewer, "edit");
  const row = db.select().from(wikiPresentations).where(eq(wikiPresentations.id, id)).get();
  if (!row) throw new Error("Missing presentation");
  db.insert(wikiPresentationRevisions).values({
    presentationId: id, createdBy: viewer.id, label: z.string().trim().min(1).max(100).parse(label),
    title: row.title, elementsJson: row.elementsJson, pathJson: row.pathJson,
  }).run();
}

export async function previewSelection(id: string, ids: string[], title: string) {
  const viewer = await requireUserOrThrow();
  requirePresentationAccess(idSchema.parse(id), viewer, "owner");
  const source = getPresentation(id, viewer);
  if (!source) return null;
  const snapshot = selectionSnapshot(source, idSchema.array().min(1).max(500).parse(ids), z.string().trim().min(1).max(200).parse(title));
  if (!snapshot) return null;
  return { snapshot, digest: createHash("sha256").update(JSON.stringify(snapshot)).digest("hex") };
}

export async function publishSelection(id: string, ids: string[], title: string, digest: string) {
  // Re-read and compare the saved projection before rotating the public token.
  const current = await previewSelection(id, ids, title);
  if (!current || current.digest !== digest) return null;
  const publicSnapshotJson = JSON.stringify(current.snapshot);
  const token = randomBytes(32).toString("hex");
  const values = { publicTokenHash: presentationTokenHash(token), publicSnapshotJson };
  db.insert(wikiPresentationAccess).values({ presentationId: id, ...values })
    .onConflictDoUpdate({ target: wikiPresentationAccess.presentationId, set: values }).run();
  return token;
}
