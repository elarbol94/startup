"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useReactFlow } from "@xyflow/react";
import type { PresentationElement } from "../../lib/presentation";

export function ConnectorHandle({ from, connect }: { from: PresentationElement; connect: (from: string, to: string) => boolean }) {
  const flow = useReactFlow();
  const t = useTranslations("wiki.presentations.workspace");
  const [point, setPoint] = useState<{x:number;y:number} | null>(null);
  const x = from.x + from.width + 20, y = from.y + from.height / 2;
  return <div data-presentation-overlay className="absolute z-[1001]" style={{left:x, top:y}}>
    {point && <svg className="pointer-events-none absolute overflow-visible" width="1" height="1"><line x2={point.x-x} y2={point.y-y} stroke="currentColor" strokeDasharray="5 3" strokeWidth="2" /></svg>}
    <button type="button" aria-label={t("connect")} title={t("connect")} data-testid="workspace-connect"
      className="nodrag nopan pointer-events-auto absolute grid size-6 -translate-1/2 touch-none place-items-center rounded-full bg-primary text-primary-foreground shadow"
      onPointerDown={event => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) setPoint(flow.screenToFlowPosition({ x:event.clientX, y:event.clientY })); }}
      onLostPointerCapture={() => setPoint(null)}
      onPointerUp={event => {
        const target = document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>(".react-flow__node")?.dataset.id;
        if (target && target !== from.id) connect(from.id, target);
      }}><Plus className="size-4" /></button>
  </div>;
}
