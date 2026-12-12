"use client";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { clientUUID } from "@/lib/client-uuid";
import { insertBoardCards } from "../../lib/presentation-board-edits";
import { unionBounds } from "../../lib/presentation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Brain, Expand, LayoutDashboard, Minimize2, MonitorPlay, Search, Sparkles, Unplug, Users, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackupDialog } from "./backup";
import type { WorkspaceProps } from "./types";

const dialogs = {
  find: dynamic(() => import("./find").then(m => m.FindDialog)),
  preview: dynamic(() => import("./preview").then(m => m.PreviewDialog)),
  workshop: dynamic(() => import("./workshop").then(m => m.WorkshopDialog)),
  integrations: dynamic(() => import("./integrations").then(m => m.IntegrationsDialog)),
  assistant: dynamic(() => import("./assistant").then(m => m.AssistantDialog)),
  // Recovery must open even if the network disappeared before the first use.
  backup: BackupDialog,
};
const icons = { find: Search, workshop: Users, integrations: Workflow, assistant: Sparkles, backup: Unplug, preview: MonitorPlay };

export function WorkspaceTools({ workspace, brainstorm, change, focus, present }: {
  workspace: WorkspaceProps; brainstorm: boolean; change: (active: boolean) => void; focus: () => void; present: () => void;
}) {
  const t = useTranslations("wiki.presentations.workspace");
  const [dialog, open] = useState<keyof typeof dialogs | null>(null);
  function addIdeas(ideas:string[]) {
    const { canvas, sceneId, disabled, viewportCenter, dispatch, focusBounds, setSelectedIds } = workspace;
    const cards = ideas.map(text => ({text,id:clientUUID()}));
    const point = viewportCenter();
    const insert = (elements: typeof canvas.elements) => insertBoardCards(elements, sceneId, cards, point, "mint");
    const next = insert(canvas.elements);
    if (disabled || next === canvas.elements) { toast.error(t("noSpace")); return false; }
    dispatch({type:"edit", separate:true, at:Date.now(), elements:insert});
    setSelectedIds(cards.map(c => c.id));
    const bounds = unionBounds(next.slice(canvas.elements.length));
    if (bounds) focusBounds(bounds);
    return true;
  }
  const Active = dialog && dialogs[dialog];
  return <div className="flex items-center gap-1">
    <div className="flex rounded-lg bg-muted p-0.5">
      {(["brainstorm", "design"] as const).map(mode => {
        const Icon = mode === "brainstorm" ? Brain : LayoutDashboard;
        const active = brainstorm === (mode === "brainstorm");
        return <Button key={mode} type="button" size="xs" title={t(mode)} aria-label={t(mode)} aria-pressed={active}
          data-testid={"workspace-" + mode} variant={active ? "outline" : "ghost"} onClick={() => change(mode === "brainstorm")}>
          <Icon /><span className="hidden xl:inline">{t(mode)}</span></Button>;
      })}
    </div>
    {(Object.keys(icons) as (keyof typeof icons)[]).map(id => {
      const Icon = icons[id];
      return <Button key={id} type="button" variant="ghost" size="xs" data-testid={"workspace-" + id} title={t(id)} aria-label={t(id)} onClick={() => open(id)}>
        <Icon />{(id === "workshop" || id === "preview" || id === "assistant") && <span className="hidden 2xl:inline">{t(id)}</span>}
      </Button>;
    })}
    <Button type="button" variant="ghost" size="icon-xs" data-testid="workspace-focus" title={t("focus")} aria-label={t("focus")} onClick={focus}><Expand /></Button>
    {Active && <Active {...workspace} open onOpenChange={value => { if (!value) open(null); }} present={present} addIdeas={addIdeas} />}
  </div>;
}

export function ExitFocus({ exit }: { exit: () => void }) {
  const t = useTranslations("wiki.presentations.workspace");
  return <Button type="button" variant="outline" size="xs" onClick={exit} data-testid="workspace-exit"><Minimize2 />{t("exit")}</Button>;
}
