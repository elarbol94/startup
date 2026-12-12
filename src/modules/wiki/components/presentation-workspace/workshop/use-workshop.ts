"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkshopState, WorkshopSummary } from "../../../presentation-workshop-model";
import type { WorkshopCommand } from "../../../presentation-workshop-validation";

type WorkshopError = "access" | "changed" | "invalid" | "failed";
type Sample = { data: WorkshopState | WorkshopSummary; receivedAt: number; url: string };
const REFRESH_MS = 2000;

function responseError(status: number): WorkshopError {
  if (status === 401 || status === 403) return "access";
  if (status === 409) return "changed";
  if (status === 400 || status === 413) return "invalid";
  return "failed";
}

export function useWorkshop(presentationId: string, open: boolean, roundId: string | null, showTimer: boolean) {
  const [sample, setSample] = useState<Sample | null>(null);
  const [loadError, setLoadError] = useState<WorkshopError | null>(null);
  const [commandError, setCommandError] = useState<WorkshopError | null>(null);
  const [pending, setPending] = useState(false);
  const writing = useRef(false);
  const generation = useRef(0);
  const endpoint = `/api/wiki/presentations/${encodeURIComponent(presentationId)}/workshop`;
  const url = open ? endpoint + (roundId ? `?round=${encodeURIComponent(roundId)}` : "") : `${endpoint}?summary=1`;

  useEffect(() => {
    if (!open && !showTimer) return;
    let active = true;
    let request: AbortController | null = null;
    async function refresh() {
      if (request || writing.current || document.visibilityState === "hidden") return;
      const current = new AbortController();
      request = current;
      const version = generation.current;
      try {
        const response = await fetch(url, { signal: current.signal, cache: "no-store" });
        if (!response.ok) {
          if (!active || version !== generation.current) return;
          const error = responseError(response.status);
          if (error === "access") setSample(null);
          setLoadError(error);
          return;
        }
        const data = await response.json() as WorkshopState | WorkshopSummary;
        if (active && version === generation.current) {
          setSample({ data, receivedAt: performance.now(), url });
          setLoadError(null);
        }
      } catch {
        if (active && version === generation.current) setLoadError("failed");
      } finally {
        request = null;
      }
    }
    void refresh();
    const interval = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      request?.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [open, showTimer, url]);

  const send = useCallback(async (command: WorkshopCommand) => {
    if (writing.current) return false;
    writing.current = true;
    generation.current += 1;
    setPending(true);
    setCommandError(null);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(command),
      });
      if (!response.ok) {
        const error = responseError(response.status);
        if (error === "access") setSample(null);
        setCommandError(error);
        return false;
      }
      const data = await response.json() as WorkshopState;
      setSample({ data, receivedAt: performance.now(), url });
      setLoadError(null);
      return true;
    } catch {
      setCommandError("failed");
      return false;
    } finally {
      writing.current = false;
      setPending(false);
    }
  }, [url]);

  const current = sample?.url === endpoint || sample?.url.startsWith(`${endpoint}?`) ? sample : null;
  const loading = current?.url !== url;
  return {
    summary: current?.data ?? null,
    receivedAt: current?.receivedAt ?? 0,
    state: open && current && "rounds" in current.data ? current.data : null,
    loadError,
    commandError,
    pending: pending || loading,
    send,
  };
}

export type WorkshopConnection = ReturnType<typeof useWorkshop>;
