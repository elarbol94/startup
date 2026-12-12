"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { checkPresentationAssistant, generatePresentationAssistant } from "../../presentation-assistant-actions";
import { prepareAssistantEdit } from "../../lib/presentation-assistant-edit";
import { generateLocalAssistantDraft } from "../../lib/presentation-assistant-local";
import { ASSISTANT_PROMPT_LIMIT, assistantModes, assistantRequestSchema, validateAssistantDraft, type AssistantDraft, type AssistantMode } from "../../lib/presentation-assistant-model";
import { collectAssistantSources, scopeAssistantGroups, type AssistantSources } from "../../lib/presentation-assistant-sources";
import type { WorkspaceDialogProps } from "./types";

const requiresSelection = new Set<AssistantMode>(["group", "summary"]);
const takesDescription = new Set<AssistantMode>(["mindmap", "assumptions", "outline", "pitch", "executive"]);
type Preview = { draft: AssistantDraft; source: AssistantSources; provider: "local" | "openai" };
type Issue = "assistantFailed" | "unavailable" | "changed" | "limit" | "locked";

function AssistantPreview({ preview }: { preview: Preview }) {
  const t = useTranslations("wiki.presentations.assistant");
  const { draft, source, provider } = preview;
  return (
    <section className="min-w-0 space-y-3 rounded-lg border bg-muted/25 p-3 sm:p-4" data-testid="assistant-preview" aria-live="polite" aria-label={t("preview")}>
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">{t(provider === "local" ? "localResult" : "openaiResult")}</p>
        <h3 className="text-base font-semibold wrap-break-word">{draft.title}</h3>
        {source.scope.mode === "outline" && <p className="text-sm text-muted-foreground">{t("frameCount", { count: draft.sections.length })}</p>}
        {source.scope.mode === "notes" && <p className="text-sm text-muted-foreground">{t("notesAppend")}</p>}
      </div>
      {draft.sections.length ? (
        <ol className="grid list-none gap-2">
          {draft.sections.map((section, index) => {
            const groupLines = source.scope.mode === "group" ? section.keys.map((key) => source.entries.find((entry) => entry.key === key)?.text ?? "") : [];
            const lines = [...section.lines, ...groupLines].filter(Boolean);
            return (
              <li key={index} className="min-w-0 space-y-1.5 rounded-md border bg-background p-3" data-testid="assistant-section">
                <h4 className="font-medium wrap-break-word">{source.scope.mode === "outline" ? `${index + 1}. ` : ""}{section.title}</h4>
                {lines.length > 0 && <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{lines.map((line, i) => <li key={i} className="wrap-break-word">{line}</li>)}</ul>}
                {section.notes && (
                  <div className="space-y-1 border-t pt-2">
                    {source.scope.mode !== "notes" && <p className="text-xs font-medium text-muted-foreground">{t("modes.notes")}</p>}
                    <p className="whitespace-pre-line wrap-break-word">{section.notes}</p>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      ) : <p className="text-muted-foreground">{t("noGroups")}</p>}
    </section>
  );
}

function AssistantForm(props: WorkspaceDialogProps) {
  const { presentation, canvas, sceneId, selectedIds, disabled, dispatch, viewportCenter, setSelectedIds, focusBounds, showPath, onOpenChange } = props;
  const t = useTranslations("wiki.presentations.assistant");
  const locale = useLocale().startsWith("de") ? "de" : "en";
  const [mode, setMode] = useState<AssistantMode>("outline");
  const [prompt, setPrompt] = useState("");
  const [provider, setProvider] = useState<boolean | null>(null);
  const [consent, setConsent] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState<Issue | null>(null);
  const source = useMemo(() => collectAssistantSources(canvas.elements, canvas.steps, {
    sceneId, mode, locale, selection: selectedIds, prompt: takesDescription.has(mode) ? prompt : "",
  }), [canvas.elements, canvas.steps, sceneId, mode, locale, selectedIds, prompt]);
  const requestKey = JSON.stringify(source.request);
  const valid = assistantRequestSchema.safeParse(source.request).success;
  const applyLabel = preview?.source.scope.mode === "outline" ? "applyOutline" : preview?.source.scope.mode === "notes" ? "applyNotes"
    : preview?.source.scope.mode === "group" ? "applyGroups" : preview?.source.scope.mode === "mindmap" ? "applyMap" : "applyText";

  useEffect(() => {
    if (disabled) return;
    let active = true;
    void checkPresentationAssistant(presentation.id).then(
      (available) => { if (active) setProvider(available); },
      () => { if (active) setProvider(false); },
    );
    return () => { active = false; };
  }, [presentation.id, disabled]);

  function clearDraft() {
    setPreview(null);
    setIssue(null);
    setConsent(null);
  }

  function displayDraft(value: unknown, usedProvider: Preview["provider"]) {
    const draft = validateAssistantDraft(source.request, value);
    if (!draft) { setIssue("assistantFailed"); return; }
    setPreview({ draft: mode === "group" ? scopeAssistantGroups(draft, source) : draft, source, provider: usedProvider });
  }

  function draftLocally() {
    if (!valid || disabled || pending) return;
    clearDraft();
    displayDraft(generateLocalAssistantDraft(source.request), "local");
  }

  async function draftWithOpenAi() {
    if (!valid || disabled || pending || !provider || consent !== requestKey) return;
    clearDraft();
    setPending(true);
    try {
      const answer = await generatePresentationAssistant({ presentationId: presentation.id, consent: true, request: source.request });
      if (answer.status === "ok") displayDraft(answer.draft, "openai");
      else setIssue(answer.status === "unavailable" ? "unavailable" : "assistantFailed");
    } catch {
      setIssue("assistantFailed");
    } finally {
      setPending(false);
    }
  }

  function applyPreview() {
    if (!preview || !preview.draft.sections.length || disabled) return;
    if (preview.source.scope.sceneId !== sceneId) { setIssue("changed"); return; }
    const result = prepareAssistantEdit(canvas, preview.source, preview.draft, viewportCenter());
    if ("error" in result) { setIssue(result.error); return; }
    dispatch(result.action);
    if (result.selectedIds.length) setSelectedIds(result.selectedIds);
    if (result.bounds) focusBounds(result.bounds);
    if (preview.source.scope.mode === "outline" || preview.source.scope.mode === "notes") showPath();
    onOpenChange(false);
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Sparkles className="size-4 text-primary" aria-hidden />{t("title")}</DialogTitle>
        <DialogDescription>{t("description")}</DialogDescription>
      </DialogHeader>
      <form className="grid min-w-0 gap-4" onSubmit={(event) => { event.preventDefault(); draftLocally(); }}>
        <label className="grid gap-1.5 font-medium">
          {t("task")}
          <select value={mode} disabled={disabled || pending} onChange={(event) => { setMode(event.target.value as AssistantMode); clearDraft(); }}
            className="w-full rounded-md border border-input bg-background px-2.5 py-2 font-normal focus-visible:outline-2 focus-visible:outline-ring" data-testid="assistant-mode">
            {assistantModes.map((item) => <option value={item} key={item}>{t(`modes.${item}`)}</option>)}
          </select>
        </label>
        {takesDescription.has(mode) && (
          <label className="grid gap-1.5 font-medium">
            {t(mode === "mindmap" ? "topic" : "brief")}
            <Textarea value={prompt} maxLength={ASSISTANT_PROMPT_LIMIT} disabled={disabled || pending}
              onChange={(event) => { setPrompt(event.target.value); clearDraft(); }} className="min-h-24 font-normal" data-testid="assistant-prompt" />
          </label>
        )}
        {mode !== "mindmap" && (
          <details className="rounded-md border bg-background p-3 text-sm">
            <summary className="cursor-pointer font-medium">{t("sourceCount", { count: source.entries.length })}</summary>
            <p className="mt-2 text-muted-foreground">{t(mode === "notes" ? "noteSources" : requiresSelection.has(mode) || selectedIds.length ? "selectionSources" : "sceneSources")}</p>
            {!!source.entries.length && <ul className="mt-2 max-h-40 list-disc space-y-1 overflow-y-auto pl-5 text-muted-foreground">{source.entries.map(({ key, text }) => <li key={key} className="whitespace-pre-line wrap-break-word">{text}</li>)}</ul>}
            {source.limited && <p className="mt-2 text-muted-foreground">{t("sourceLimit")}</p>}
          </details>
        )}
        {!valid && <p className="text-sm text-muted-foreground">{t(`needs.${mode}`)}</p>}
        {provider === true ? (
          <label className="flex items-start gap-2 rounded-md border bg-muted/25 p-3 text-sm">
            <input type="checkbox" className="mt-1 size-4 accent-primary" disabled={disabled || pending || !valid}
              checked={valid && consent === requestKey} onChange={(event) => setConsent(event.target.checked ? requestKey : null)} />
            <span>{t("consent")}</span>
          </label>
        ) : provider === false && <p className="text-sm text-muted-foreground">{t("localOnly")}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline" disabled={!valid || disabled || pending} data-testid="assistant-generate-local">{t("draftLocal")}</Button>
          {provider === true && <Button type="button" variant="outline" disabled={!valid || disabled || pending || consent !== requestKey}
            onClick={() => void draftWithOpenAi()}>{t(pending ? "drafting" : "draftOpenAi")}</Button>}
        </div>
      </form>
      {issue && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{t(issue)}</p>}
      {preview && <AssistantPreview preview={preview} />}
      <DialogFooter showCloseButton>
        {preview && <Button type="button" disabled={disabled || pending || !preview.draft.sections.length} onClick={applyPreview} data-testid="assistant-apply">{t(applyLabel)}</Button>}
      </DialogFooter>
    </>
  );
}

export function AssistantDialog(props: WorkspaceDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-2xl" data-testid="presentation-assistant-dialog">
        {props.open && <AssistantForm {...props} />}
      </DialogContent>
    </Dialog>
  );
}
