"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { BarChart3, FolderKanban, Link2, ListTodo } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isPresentationElementLocked, type PresentationElement } from "../../lib/presentation";
import { integrationAccountingChart, integrationLinkElement, integrationPosition, presentationWorkSelection } from "../../lib/presentation-integration-elements";
import { presentationIntegrationOptions } from "../../presentation-integration-actions";
import { AccountingForm } from "./integrations/accounting-form";
import { ReferencePicker } from "./integrations/reference-picker";
import { WorkForm, type IntegrationOptions } from "./integrations/work-form";
import type { WorkspaceDialogProps } from "./types";

function IntegrationTools({ canvas, presentation, selectedIds, disabled, dispatch, viewportCenter, sceneId, setSelectedIds, focusBounds, revealAtZoom, flush, setWorking, onOpenChange }: WorkspaceDialogProps & { setWorking: (working: boolean) => void }) {
  const t = useTranslations("wiki.presentations.integrations");
  const [options, setOptions] = useState<IntegrationOptions | null>();
  const selection = presentationWorkSelection(canvas.elements, selectedIds);
  const selectedChart = selectedIds.length === 1 ? canvas.elements.find((element) => element.type === "chart" && element.id === selectedIds[0]) : undefined;
  const accountingSource = selectedChart?.type === "chart" ? selectedChart.content.accounting : undefined;
  const updateChart = Boolean(accountingSource && selectedChart && !isPresentationElementLocked(canvas.elements, selectedChart.id));
  const canInsert = !disabled && canvas.elements.length < 500;
  useEffect(() => {
    let cancelled = false;
    presentationIntegrationOptions(presentation.id).then(
      (options) => { if (!cancelled) setOptions(options); },
      () => { if (!cancelled) setOptions(null); },
    );
    return () => { cancelled = true; };
  }, [presentation.id]);
  const [initialTab] = useState(accountingSource ? "accounting" : selection.project ? "project" : selection.task ? "task" : "link");
  const [tab, setTab] = useState(initialTab);
  const [working, changeWorking] = useState(false);
  const onWorkingChange = (next: boolean) => { changeWorking(next); setWorking(next); };
  const geometry = (width: number, height: number) => integrationPosition(canvas.elements, selectedIds, viewportCenter, sceneId, width, height);

  function insert(element: PresentationElement, close: boolean) {
    if (!canInsert) return;
    dispatch({ type: "edit", at: Date.now(), separate: true, elements: (current) => current.length < 500 ? [...current, element] : current });
    if (close) {
      setSelectedIds([element.id]);
      if (revealAtZoom) revealAtZoom(element);
      else focusBounds(element);
      onOpenChange(false);
    }
  }
  function link(label: string, href: string, close: boolean) {
    insert(integrationLinkElement(geometry(Math.min(520, Math.max(220, label.length * 13 + 20)), label.length > 38 ? 88 : 48), label, href), close);
  }

  if (!options) return <p role={options === null ? "alert" : "status"} className="text-sm text-muted-foreground">{t(options === null ? "loadError" : "loading")}</p>;
  const records = { task: ListTodo, project: FolderKanban, link: Link2, accounting: BarChart3 } as const;

  return <Tabs value={tab} onValueChange={(value) => { if (!working) setTab(String(value)); }}>
    <TabsList variant="line" aria-label={t("title")}>
      {Object.entries(records).map(([key, Icon]) => <TabsTrigger key={key} value={key} disabled={working}>
        <Icon className="size-4" aria-hidden /> {t(`tabs.${key as keyof typeof records}`)}
      </TabsTrigger>)}
    </TabsList>
    {(["task", "project"] as const).map((mode) => <TabsContent key={mode} value={mode} className="pt-2">
      <WorkForm mode={mode} selection={selection} options={options} presentationId={presentation.id} sceneId={sceneId}
        canInsert={canInsert} onWorkingChange={onWorkingChange} flush={flush} onLink={(label, href) => link(label, href, false)} />
    </TabsContent>)}
    <TabsContent value="link" className="pt-2">
      <ReferencePicker presentationId={presentation.id} employees={options.employees} canInsert={canInsert} onLink={(label, href) => link(label, href, true)} />
    </TabsContent>
    <TabsContent value="accounting" className="pt-2">
      <AccountingForm presentationId={presentation.id} allowed={options.accounting} canInsert={canInsert || updateChart} initial={accountingSource} updating={updateChart} onInsert={(source, title) => {
        if (disabled) return;
        if (!updateChart || !selectedChart) {
          insert(integrationAccountingChart(geometry(580, 320), title, source), true);
          return;
        }
        dispatch({ type: "edit", at: Date.now(), separate: true, elements: (current) => current.map((element) =>
          element.type === "chart" && element.id === selectedChart.id && !isPresentationElementLocked(current, element.id)
            ? { ...element, content: { ...element.content, title, accounting: source } } : element) });
        onOpenChange(false);
      }} />
    </TabsContent>
    {!canInsert && !updateChart && <p className="mt-2 text-xs text-muted-foreground">{t("canvasFull")}</p>}
  </Tabs>;
}

export function IntegrationsDialog(props: WorkspaceDialogProps) {
  const t = useTranslations("wiki.presentations.integrations");
  const [working, setWorking] = useState(false);
  return <Dialog open={props.open} onOpenChange={(open) => { if (!working) props.onOpenChange(open); }}>
    <DialogContent className="sm:max-w-2xl" showCloseButton={!working}>
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{t("descriptionLine")}</DialogDescription>
      </DialogHeader>
      {props.open && <IntegrationTools {...props} setWorking={setWorking} />}
    </DialogContent>
  </Dialog>;
}
