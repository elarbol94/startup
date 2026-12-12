import { z } from "zod";

export const assistantModes = ["group", "mindmap", "summary", "assumptions", "outline", "notes", "pitch", "executive"] as const;
export type AssistantMode = (typeof assistantModes)[number];

export const ASSISTANT_SOURCE_LIMIT = 12;
export const ASSISTANT_SOURCE_TEXT_LIMIT = 900;
export const ASSISTANT_PROMPT_LIMIT = 1800;

const sourceSchema = z.object({ key: z.string().regex(/^s[1-9]\d?$/), text: z.string().trim().min(1).max(ASSISTANT_SOURCE_TEXT_LIMIT) });
export const assistantRequestSchema = z.object({
  mode: z.enum(assistantModes),
  locale: z.enum(["de", "en"]),
  prompt: z.string().trim().max(ASSISTANT_PROMPT_LIMIT),
  sources: z.array(sourceSchema).max(ASSISTANT_SOURCE_LIMIT),
}).superRefine(({ mode, sources, prompt }, ctx) => {
  const minimum = mode === "group" ? 2 : 1;
  if (new Set(sources.map(({ key }) => key)).size !== sources.length
    || (mode === "mindmap" ? !prompt || sources.length > 0 : sources.length < minimum && (!prompt || mode === "group" || mode === "summary" || mode === "notes"))) {
    ctx.addIssue({ code: "custom", message: "Invalid assistant sources" });
  }
});
export type AssistantRequest = z.infer<typeof assistantRequestSchema>;

const sectionSchema = z.object({
  title: z.string().trim().min(1).max(120),
  lines: z.array(z.string().trim().min(1).max(240)).max(6),
  keys: z.array(z.string().regex(/^s[1-9]\d?$/)).max(ASSISTANT_SOURCE_LIMIT),
  notes: z.string().trim().max(1800),
});
export const assistantDraftSchema = z.object({
  title: z.string().trim().min(1).max(120),
  sections: z.array(sectionSchema).max(ASSISTANT_SOURCE_LIMIT),
});
export type AssistantDraft = z.infer<typeof assistantDraftSchema>;
export type AssistantSection = z.infer<typeof sectionSchema>;

const sectionLimits: Record<AssistantMode, [number, number]> = {
  group: [0, 6], mindmap: [2, 6], summary: [1, 4], assumptions: [1, 4],
  outline: [2, 6], notes: [1, ASSISTANT_SOURCE_LIMIT], pitch: [1, 4], executive: [1, 4],
};

export function validateAssistantDraft(request: AssistantRequest, value: unknown): AssistantDraft | null {
  const parsed = assistantDraftSchema.safeParse(value);
  if (!parsed.success) return null;
  const { sections } = parsed.data;
  const [minimum, maximum] = sectionLimits[request.mode];
  if (sections.length < minimum || sections.length > maximum) return null;
  const sources = new Set(request.sources.map(({ key }) => key));
  const used = new Set<string>();
  for (const section of sections) {
    if (request.mode === "group" || request.mode === "notes") {
      if (section.lines.length) return null;
      if (request.mode === "group" && (section.keys.length < 2 || section.notes)) return null;
      if (request.mode === "notes" && (section.keys.length !== 1 || !section.notes)) return null;
      for (const key of section.keys) {
        if (!sources.has(key) || used.has(key)) return null;
        used.add(key);
      }
    } else {
      if (section.keys.length || (request.mode !== "outline" && section.notes)) return null;
      if (request.mode === "mindmap" ? section.lines.length > 2 : !section.lines.length) return null;
    }
  }
  if (request.mode === "notes" && used.size !== sources.size) return null;
  return parsed.data;
}
