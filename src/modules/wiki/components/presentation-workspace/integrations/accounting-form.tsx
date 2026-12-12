"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { BarChart3, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { accountingMetrics, accountingSourceSchema, type AccountingPoint, type AccountingSource } from "../../../lib/presentation-integration-model";
import { integrationAccountingChart } from "../../../lib/presentation-integration-elements";
import { PresentationContent } from "../../presentation-content";
import { loadAccountingPoints, refreshAccountingCharts } from "./accounting-chart";
import { selectClassName } from "./work-form";

export function AccountingForm({ presentationId, allowed, canInsert, initial, updating, onInsert }: {
  presentationId: string;
  allowed: boolean;
  canInsert: boolean;
  initial?: AccountingSource;
  updating: boolean;
  onInsert: (source: AccountingSource, title: string) => void;
}) {
  const t = useTranslations("wiki.presentations.integrations");
  const [year, setYear] = useState(String(initial?.year ?? new Date().getFullYear()));
  const [metric, setMetric] = useState<AccountingSource["metric"]>(initial?.metric ?? "balance");
  const [result, setResult] = useState<{ key: string; points: AccountingPoint[] | null }>();
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const key = `${year}:${metric}`;
  const source = accountingSourceSchema.safeParse({ year: Number(year), metric });
  const title = t("accountingTitle", { metric: t(`metrics.${metric}`), year });
  const points = key === result?.key ? result.points : undefined;
  const preview = source.success && points ? integrationAccountingChart({ id: "preview", x: 0, y: 0, width: 580, height: 270, rotation: 0, parentId: undefined }, title, source.data) : null;

  async function refresh() {
    if (!source.success || loading) return;
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    try {
      const points = await loadAccountingPoints(presentationId, source.data, request.signal);
      if (request.signal.aborted) return;
      setResult({ key, points });
      refreshAccountingCharts(presentationId);
    } catch {
      if (!request.signal.aborted) setResult({ key, points: null });
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }

  if (!allowed) return <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{t("accountingUnavailable")}</p>;
  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">{t("accountingPrivate")}</p>
    <div className="grid gap-3 sm:grid-cols-[minmax(0,0.6fr)_minmax(0,1.4fr)]">
      <label className="grid gap-1 text-sm font-medium">{t("year")}
        <Input type="number" min={1900} max={9999} value={year} disabled={loading} onChange={(event) => setYear(event.target.value)} />
      </label>
      <label className="grid gap-1 text-sm font-medium">{t("metric")}
        <select className={selectClassName} value={metric} disabled={loading} onChange={(event) => setMetric(event.target.value as AccountingSource["metric"])}>
          {accountingMetrics.map((metric) => <option key={metric} value={metric}>{t(`metrics.${metric}`)}</option>)}
        </select>
      </label>
    </div>
    {loading && <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>}
    {!loading && points === null && <p role="alert" className="text-sm text-destructive">{t("loadError")}</p>}
    {!loading && preview && points && <div className="h-52 rounded-lg border p-2" data-testid="accounting-chart-preview">
      <PresentationContent element={{ ...preview, content: { ...preview.content, accounting: undefined, data: points } }} interactive={false} showDenseChartLabels />
    </div>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button size="sm" variant="outline" disabled={!source.success || loading} onClick={() => void refresh()}>
        <RefreshCw className="size-4" /> {t("refreshData")}
      </Button>
      <Button size="sm" disabled={!canInsert || !source.success || loading} onClick={() => { if (source.success) onInsert(source.data, title); }}>
        <BarChart3 className="size-4" /> {t(updating ? "updateChart" : "insertChart")}
      </Button>
    </div>
  </div>;
}
