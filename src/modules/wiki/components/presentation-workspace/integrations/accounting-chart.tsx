"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { PresentationElement } from "../../../lib/presentation";
import type { AccountingSource, AccountingPoint } from "../../../lib/presentation-integration-model";
import { PresentationContent } from "../../presentation-content";

const refreshEvent = "presentation-accounting-refresh";

export function refreshAccountingCharts(presentationId: string) {
  window.dispatchEvent(new CustomEvent(refreshEvent, { detail: presentationId }));
}

export async function loadAccountingPoints(presentationId: string, source: AccountingSource, signal?: AbortSignal): Promise<AccountingPoint[]> {
  const search = new URLSearchParams({ year: String(source.year), metric: source.metric });
  const response = await fetch(`/api/wiki/presentations/${encodeURIComponent(presentationId)}/integrations/accounting?${search}`, { cache: "no-store", signal });
  if (!response.ok) throw new Error("Accounting data unavailable");
  const payload = await response.json() as { data: AccountingPoint[] };
  return payload.data;
}

type Chart = Extract<PresentationElement, { type: "chart" }>;

export function LiveAccountingChart({ element, presentationId, interactive }: {
  element: Chart & { content: { accounting: AccountingSource } };
  presentationId: string;
  interactive: boolean;
}) {
  const t = useTranslations("wiki.presentations.integrations");
  const { year, metric } = element.content.accounting;
  const [generation, setGeneration] = useState(0);
  const [result, setResult] = useState<{ key: string; data: AccountingPoint[] | null }>();
  const key = `${presentationId}:${year}:${metric}:${generation}`;
  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent<unknown>).detail === presentationId) setGeneration((current) => current + 1);
    };
    window.addEventListener(refreshEvent, refresh);
    return () => window.removeEventListener(refreshEvent, refresh);
  }, [presentationId]);
  useEffect(() => {
    const controller = new AbortController();
    loadAccountingPoints(presentationId, { year, metric }, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ key, data }); },
      () => { if (!controller.signal.aborted) setResult({ key, data: null }); },
    );
    return () => controller.abort();
  }, [presentationId, year, metric, key]);

  if (result?.key === key && result.data) {
    return <PresentationContent element={{ ...element, content: { ...element.content, accounting: undefined, data: result.data } }} interactive={interactive} showDenseChartLabels />;
  }
  return <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-current text-center" role="status">
    <strong>{element.content.title}</strong>
    <span>{result?.key === key ? t("accountingUnavailable") : t("loading")}</span>
  </div>;
}
