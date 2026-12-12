"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { TimerIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { workshopTimerRemaining, type WorkshopSummary } from "../../../presentation-workshop-model";
import type { WorkshopConnection } from "./use-workshop";

export function useTimerDisplay(summary: WorkshopSummary | null, receivedAt: number) {
  const [tick, setTick] = useState(0);
  const timer = summary?.timer;
  const now = (summary?.serverNow ?? 0) + Math.max(0, tick - receivedAt);
  const remaining = workshopTimerRemaining(timer ?? null, now);
  const running = Boolean(timer?.endsAt && remaining > 0);
  const paused = timer?.pausedMs != null;
  useEffect(() => {
    if (!running) return;
    const interval = window.setInterval(() => setTick(performance.now()), 200);
    return () => window.clearInterval(interval);
  }, [running]);

  const seconds = Math.ceil(remaining / 1000);
  const value = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  return { value, running, paused, phase: timer ? (paused ? "paused" : running ? "running" : "finished") : "inactive" };
}

export function WorkshopTimerPanel({ workshop, facilitator }: { workshop: WorkshopConnection; facilitator: boolean }) {
  const t = useTranslations("wiki.presentations.workshopTools");
  const [duration, setDuration] = useState("120");
  const { value, running, paused, phase } = useTimerDisplay(workshop.summary, workshop.receivedAt);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4 rounded-lg border bg-muted/40 p-4">
        <TimerIcon aria-hidden className="size-6 text-muted-foreground" />
        <div>
          <div role="timer" data-testid="workshop-countdown" className="font-mono text-3xl tabular-nums">{value}</div>
          <p aria-live="polite" className="text-sm text-muted-foreground">{t(`timerState.${phase}`)}</p>
        </div>
      </div>
      {facilitator && (
        <div className="space-y-3">
          {!running && !paused && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
              event.preventDefault();
              void workshop.send({ action: "startTimer", seconds: Number(duration) });
            }}>
              <label className="grid gap-1">
                <span className="font-medium">{t("timerDuration")}</span>
                <Input type="number" min={1} max={3600} required value={duration} onChange={(event) => setDuration(event.target.value)} />
              </label>
              <Button type="submit" disabled={workshop.pending}>{t("startTimer")}</Button>
            </form>
          )}
          {phase !== "inactive" && (
            <div className="flex flex-wrap gap-2">
              {running && <Button variant="outline" type="button" disabled={workshop.pending} onClick={() => void workshop.send({ action: "pauseTimer" })}>{t("pauseTimer")}</Button>}
              {paused && <Button variant="outline" type="button" disabled={workshop.pending} onClick={() => void workshop.send({ action: "resumeTimer" })}>{t("resumeTimer")}</Button>}
              <Button variant="outline" type="button" disabled={workshop.pending} onClick={() => void workshop.send({ action: "clearTimer" })}>{t("clearTimer")}</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
