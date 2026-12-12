import { createId } from "@paralleldrive/cuid2";
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "@/db/core-schema";
import { wikiPresentations } from "./presentation-schema";

export const wikiPresentationWorkshopTimers = sqliteTable("wiki_presentation_workshop_timers", {
  presentationId: text("presentation_id").primaryKey().references(() => wikiPresentations.id, { onDelete: "cascade" }),
  endsAt: integer("ends_at"),
  pausedMs: integer("paused_ms"),
});

export const wikiPresentationWorkshopRounds = sqliteTable("wiki_presentation_workshop_rounds", {
  id: text("id").primaryKey().$defaultFn(() => createId()),
  presentationId: text("presentation_id").notNull().references(() => wikiPresentations.id, { onDelete: "cascade" }),
  prompt: text("prompt").notNull(),
  phase: text("phase", { enum: ["collecting", "revealed", "voting", "results"] }).notNull(),
  dotLimit: integer("dot_limit"),
  createdAt: integer("created_at").notNull(),
}, (table) => [index("wiki_presentation_workshop_round_deck_idx").on(table.presentationId, table.createdAt)]);

export const wikiPresentationWorkshopEntries = sqliteTable("wiki_presentation_workshop_entries", {
  id: text("id").primaryKey(),
  presentationId: text("presentation_id").notNull().references(() => wikiPresentations.id, { onDelete: "cascade" }),
  roundId: text("round_id").references(() => wikiPresentationWorkshopRounds.id, { onDelete: "cascade" }),
  authorId: text("author_id").notNull().references(() => user.id),
  kind: text("kind", { enum: ["idea", "question", "feedback"] }).notNull(),
  body: text("body").notNull(),
  reviewed: integer("reviewed", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(),
}, (table) => [
  index("wiki_presentation_workshop_entry_round_idx").on(table.roundId, table.createdAt),
  index("wiki_presentation_workshop_entry_deck_idx").on(table.presentationId, table.createdAt),
]);

export const wikiPresentationWorkshopVotes = sqliteTable("wiki_presentation_workshop_votes", {
  roundId: text("round_id").notNull().references(() => wikiPresentationWorkshopRounds.id, { onDelete: "cascade" }),
  entryId: text("entry_id").notNull().references(() => wikiPresentationWorkshopEntries.id, { onDelete: "cascade" }),
  voterId: text("voter_id").notNull().references(() => user.id),
  dots: integer("dots").notNull(),
}, (table) => [primaryKey({ columns: [table.roundId, table.voterId, table.entryId] })]);
