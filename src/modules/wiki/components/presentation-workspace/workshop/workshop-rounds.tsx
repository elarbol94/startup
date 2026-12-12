"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { MinusIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_WORKSHOP_DOTS, MAX_WORKSHOP_IDEA, MAX_WORKSHOP_PROMPT, type WorkshopState } from "../../../presentation-workshop-model";
import { WorkshopContributionForm } from "./workshop-contribution";
import type { WorkshopConnection } from "./use-workshop";

type RoundPanelProps = {
  state: WorkshopState;
  workshop: WorkshopConnection;
  facilitator: boolean;
  onRoundChange: (id: string | null) => void;
};

function RoundPicker({ state, onRoundChange, disabled }: Pick<RoundPanelProps, "state" | "onRoundChange"> & { disabled: boolean }) {
  const t = useTranslations("wiki.presentations.workshopTools");
  if (state.rounds.length < 2) return null;
  return (
    <label className="grid gap-1 font-medium">
      <span>{t("roundPicker")}</span>
      <select className="min-w-0 rounded-md border bg-background px-2 py-1.5 font-normal" value={state.round?.id ?? ""} disabled={disabled} onChange={(event) => {
        onRoundChange(event.target.value === state.activeRoundId ? null : event.target.value);
      }}>
        {state.rounds.map(({ id, prompt }) => <option key={id} value={id}>{prompt}</option>)}
      </select>
    </label>
  );
}

export function WorkshopBrainstorm({ state, workshop, facilitator, onRoundChange }: RoundPanelProps) {
  const t = useTranslations("wiki.presentations.workshopTools");
  const [prompt, setPrompt] = useState("");
  const { round, activeRoundId } = state;
  const active = round?.id === activeRoundId;
  const canStart = facilitator && (!round || (active && (round.phase === "revealed" || round.phase === "results")));
  return (
    <div className="space-y-4">
      <RoundPicker state={state} onRoundChange={onRoundChange} disabled={workshop.pending} />
      {round ? (
        <>
          <h3 className="wrap-break-word text-base font-semibold">{round.prompt}</h3>
          {round.phase === "collecting" ? (
            <>
              <p className="text-sm text-muted-foreground">{t("privateIdeas")}</p>
              <WorkshopContributionForm key={round.id} label={t("ideaLabel")} submitLabel={t("sendIdea")} maxLength={MAX_WORKSHOP_IDEA} pending={workshop.pending}
                onSubmit={(id, body) => workshop.send({ action: "submitIdea", roundId: round.id, id, body })} />
              {facilitator && active && (
                <Button type="button" variant="outline" disabled={workshop.pending}
                  onClick={() => void workshop.send({ action: "revealIdeas", roundId: round.id })}>{t("revealIdeas")}</Button>
              )}
            </>
          ) : <p className="text-sm text-muted-foreground">{t("revealedIdeas")}</p>}
          {round.ideas.length > 0 && (
            <ul aria-label={t(round.phase === "collecting" ? "myIdeas" : "ideas")} className="grid gap-2 sm:grid-cols-2">
              {round.ideas.map((idea) => <li key={idea.id} className="rounded-lg border bg-muted/40 p-3 whitespace-pre-wrap wrap-break-word">{idea.body}</li>)}
            </ul>
          )}
        </>
      ) : <p className="text-sm text-muted-foreground">{t("noBrainstorm")}</p>}
      {canStart && (
        <form className="grid gap-2" onSubmit={async (event) => {
          event.preventDefault();
          if (await workshop.send({ action: "startRound", prompt, afterRoundId: activeRoundId })) setPrompt("");
        }}>
          <label className="grid gap-1 font-medium">
            <span>{t("promptLabel")}</span>
            <Input required maxLength={MAX_WORKSHOP_PROMPT} value={prompt} disabled={workshop.pending} onChange={(event) => setPrompt(event.target.value)} />
          </label>
          <Button type="submit" className="justify-self-start" disabled={workshop.pending || !prompt.trim()}>{t("startBrainstorm")}</Button>
        </form>
      )}
    </div>
  );
}

export function WorkshopVoting({ state, workshop, facilitator, onRoundChange }: RoundPanelProps) {
  const t = useTranslations("wiki.presentations.workshopTools");
  const [limit, setLimit] = useState("3");
  const { round, activeRoundId } = state;
  const canManage = facilitator && round?.id === activeRoundId;
  const voting = round?.phase === "voting";
  const results = round?.phase === "results";
  const remaining = (round?.dotLimit ?? 0) - (round?.ideas.reduce((sum, idea) => sum + idea.myDots, 0) ?? 0);
  return (
    <div className="space-y-4">
      <RoundPicker state={state} onRoundChange={onRoundChange} disabled={workshop.pending} />
      {round && <h3 className="wrap-break-word text-base font-semibold">{round.prompt}</h3>}
      {!round || round.phase === "collecting" ? <p className="text-muted-foreground">{t("votingAwaitsIdeas")}</p> : null}
      {round?.phase === "revealed" && (
        canManage && round.ideas.length > 0 ? (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault();
            void workshop.send({ action: "openVoting", roundId: round.id, dotLimit: Number(limit) });
          }}>
            <label className="grid gap-1 font-medium">
              <span>{t("dotLimit")}</span>
              <Input required type="number" min={1} max={MAX_WORKSHOP_DOTS} value={limit} onChange={(event) => setLimit(event.target.value)} />
            </label>
            <Button type="submit" disabled={workshop.pending}>{t("openVoting")}</Button>
          </form>
        ) : <p className="text-muted-foreground">{t(round.ideas.length ? "votingNotOpen" : "votingAwaitsIdeas")}</p>
      )}
      {voting && <p aria-live="polite" className="text-muted-foreground">{t("dotsRemaining", { count: remaining })}</p>}
      {results && <h4 className="font-medium">{t("results")}</h4>}
      {round && (voting || results) && (
        <ol className="grid gap-2">
          {round.ideas.map((idea) => (
            <li key={idea.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
              <span className="min-w-0 flex-1 basis-36 whitespace-pre-wrap wrap-break-word">{idea.body}</span>
              {voting ? (
                <span className="flex shrink-0 items-center gap-2">
                  <Button type="button" variant="outline" size="icon-sm" aria-label={t("removeDot", { idea: idea.body })} disabled={workshop.pending || idea.myDots === 0}
                    onClick={() => void workshop.send({ action: "setDots", roundId: round.id, entryId: idea.id, dots: idea.myDots - 1 })}><MinusIcon /></Button>
                  <span className="w-5 text-center tabular-nums">{idea.myDots}</span>
                  <Button type="button" variant="outline" size="icon-sm" aria-label={t("addDot", { idea: idea.body })} disabled={workshop.pending || remaining <= 0}
                    onClick={() => void workshop.send({ action: "setDots", roundId: round.id, entryId: idea.id, dots: idea.myDots + 1 })}><PlusIcon /></Button>
                </span>
              ) : <span className="shrink-0 rounded-full bg-muted px-2 py-1 text-sm font-medium">{t("totalDots", { count: idea.totalDots ?? 0 })}</span>}
            </li>
          ))}
        </ol>
      )}
      {voting && canManage && (
        <Button type="button" variant="outline" disabled={workshop.pending} onClick={() => void workshop.send({ action: "closeVoting", roundId: round.id })}>{t("closeVoting")}</Button>
      )}
    </div>
  );
}
