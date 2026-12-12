"use client";
import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { presentationTextFits } from "../../lib/presentation-layout";
import { presentationMedia } from "../../lib/presentation-media";
import { presentationSceneElements, presentationStopBounds, presentationStops, sceneOfStop, type PresentationSnapshot } from "../../lib/presentation";
import { previewSelection, publishSelection } from "../../presentation-workspace-actions";
import { PresentationScene } from "../presentation-scene";
import type { WorkspaceDialogProps } from "./types";

function MediaCheck({ snapshot }: { snapshot: PresentationSnapshot }) {
  const t = useTranslations("wiki.presentations.workspace");
  const [checked, setChecked] = useState<{total:number; failed:number} | null>(null);
  useEffect(() => {
    const queue = [...new Map(presentationMedia(snapshot.elements).map(item => [item.attachmentId,item])).values()];
    const total = queue.length;
    let failed = 0;
    const controller = new AbortController();
    async function worker() {
      while (queue.length && !controller.signal.aborted) {
        const item = queue.shift()!;
        const element = document.createElement(item.kind === "image" ? "img" : item.kind);
        if (element instanceof HTMLMediaElement) element.preload = "metadata";
        await new Promise<void>(resolve => {
          const finish = (ok: boolean) => {
            clearTimeout(timer);
            controller.signal.removeEventListener("abort", cancel);
            element.onload = element.onerror = element.onloadedmetadata = null;
            if (!ok) failed++;
            resolve();
          };
          const cancel = () => finish(false);
          const timer = setTimeout(cancel, 6000);
          controller.signal.addEventListener("abort", cancel);
          element.onload = element.onloadedmetadata = () => finish(true);
          element.onerror = cancel;
          element.src = "/api/files/" + encodeURIComponent(item.attachmentId);
        });
        element.removeAttribute("src");
      }
    }
    void Promise.all(Array.from({ length: 4 }, worker)).then(() => { if (!controller.signal.aborted) setChecked({total, failed}); });
    return () => controller.abort();
  }, [snapshot.elements]);
  return <p role="status" className={checked?.failed ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>{checked ? t("media", checked) : t("loading")}</p>;
}

export function PreviewDialog({ canvas, presentation, selectedIds, open, onOpenChange, flush, disabled, present }: WorkspaceDialogProps & {present: () => void}) {
  const t = useTranslations("wiki.presentations.workspace");
  const [selection, select] = useState(false);
  const [index, go] = useState(0);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState("");
  const [review, setReview] = useState<Awaited<ReturnType<typeof previewSelection>>>(null);
  const snapshot = selection ? review?.snapshot : canvas;
  async function changePreview(checked:boolean) {
    select(checked);
    go(0);
    setUrl("");
    setReview(null);
    if (!checked || !selectedIds.length) return;
    setBusy(true);
    try {
      if (!await flush()) throw new Error();
      setReview(await previewSelection(presentation.id, selectedIds, t("sharedTitle")));
    } catch { toast.error(t("changed")); } finally { setBusy(false); }
  }
  const stops = useMemo(() => snapshot ? presentationStops(snapshot.elements, snapshot.steps) : [], [snapshot]);
  const overflow = useMemo(() => snapshot?.elements.filter(e => e.type === "text" && !presentationTextFits(e)).length ?? 0, [snapshot?.elements]);
  const at = Math.min(index, Math.max(0, stops.length - 1));
  async function share() {
    if (!review || busy) return;
    setBusy(true);
    try {
      if (!await flush()) throw new Error();
      const token = await publishSelection(presentation.id, review.snapshot.elements.map(e => e.id), review.snapshot.title, review.digest);
      if (!token) throw new Error();
      setUrl(location.origin + "/share/presentations/" + token);
    } catch { toast.error(t("changed")); } finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
    <DialogTitle>{t("preview")}</DialogTitle>
    {presentation.role === "owner" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selection} disabled={busy}
      onChange={event => void changePreview(event.target.checked)} />{t("selection",{count:selectedIds.length})}</label>}
    {snapshot && snapshot.elements.length > 0 ? <>
      <div className="h-[42dvh] overflow-hidden rounded-lg border">
        <PresentationScene presentation={{ ...snapshot, elements: presentationSceneElements(snapshot.elements, sceneOfStop(stops, at)) }}
          index={at} bounds={presentationStopBounds(snapshot.elements, stops, at)} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Button size="sm" variant="outline" disabled={!at} onClick={() => go(at-1)}>{t("previous")}</Button>
        {snapshot.steps.length ? (at+1) + " / " + stops.length : t("free")}
        <Button size="sm" variant="outline" disabled={at+1 >= stops.length} onClick={() => go(at+1)}>{t("next")}</Button>
      </div>
      {overflow > 0 && <p className="text-sm text-amber-700">{t("overflow",{count:overflow})}</p>}
      <MediaCheck key={String(selection)} snapshot={snapshot} />
      {selection ? <>
        <p className="text-sm">{t("warning")}</p>
        <div className="h-36 rounded-lg border"><PresentationScene presentation={{...snapshot, steps:[]}} index={0} bounds={null} /></div>
        {url ? <Input aria-label={t("url")} readOnly value={url} onFocus={event => event.target.select()} /> :
          <Button data-testid="workspace-publish" disabled={disabled || busy} onClick={share}>{t("publish")}</Button>}
      </> : <Button onClick={present}>{t("start")}</Button>}
    </> : <p>{t(busy ? "reviewing" : selection ? "selectFirst" : "empty")}</p>}
  </DialogContent></Dialog>;
}
