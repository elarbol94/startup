"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CornerUpLeft, Eraser, Highlighter, Pen, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { presentationStopHeading, type PresentationElement, type PresentationPosition, type PresentationStop } from "../../lib/presentation";
import { WorkshopAudience } from "./workshop";

type Stroke = { ink: "pen" | "highlight"; points: string };
export function PresenterTools({ id, following, idle, elements, stops, position, go, pause }: {
  id:string; following:boolean; idle:boolean; elements:PresentationElement[]; stops:PresentationStop[];
  position: PresentationPosition; go: (next: PresentationPosition) => boolean; pause: () => void;
}) {
  const t = useTranslations("wiki.presentations.workspace");
  const [ink, choose] = useState<Stroke["ink"] | null>(null);
  const [strokes, draw] = useState<Stroke[]>([]);
  const [trail, setTrail] = useState<PresentationPosition[]>([]);
  const [at, setAt] = useState(position.index);
  if (position.index !== at) { setAt(position.index); draw([]); choose(null); }
  const touch = useRef(false);
  useEffect(() => {
    if (!ink) return;
    function done(event: KeyboardEvent) {
      if (event.key === "Escape" && !document.querySelector('[role="dialog"]')) {
        event.preventDefault();
        choose(null);
      }
    }
    window.addEventListener("keydown", done, true);
    return () => window.removeEventListener("keydown", done, true);
  }, [ink]);
  const [timerVisible, setTimerVisible] = useState(false);
  const hidden = idle && !ink && !timerVisible;
  const choices = useMemo(() => {
    const byId = new Map(elements.map(e => [e.id, e]));
    return stops.map((stop, i) => {
      const target = byId.get(stop.step.elementId);
      return <option key={i} value={i} disabled={i === position.index}>{i+1} · {target && presentationStopHeading(elements,target,i)}</option>;
    });
  }, [elements, stops, position.index]);
  return <>
    {(ink || strokes.length > 0) && <svg data-testid="workspace-ink"
      className={"absolute inset-0 z-30 size-full " + (ink ? "touch-none cursor-crosshair" : "pointer-events-none")}
      onPointerDown={event => {
        if (!ink || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const point = event.clientX + "," + event.clientY;
        draw(values => [...values.slice(-99), {ink, points: point + " " + point}]);
      }}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const point = " " + event.clientX + "," + event.clientY;
        draw(values => {
          const last = values.at(-1);
          if (!last || last.points.length > 60000) return values;
          return [...values.slice(0,-1), {...last, points:last.points+point}];
        });
      }}>
      {strokes.map(({ink, points}, i) => <polyline key={i} points={points} strokeLinecap="round" strokeLinejoin="round" fill="none"
        stroke={ink === "pen" ? "#e11d48" : "#facc15"} strokeOpacity={ink === "pen" ? 1 : .45} strokeWidth={ink === "pen" ? 4 : 28} />)}
    </svg>}
    <div className={"absolute top-3 right-3 z-40 flex max-w-[94%] flex-wrap items-center rounded-xl border bg-background/95 p-1 shadow-sm transition-opacity " + (hidden ? "opacity-0 focus-within:opacity-100" : "")}
      onPointerDownCapture={e => { touch.current = hidden && e.pointerType === "touch"; }}
      onClickCapture={e => { if (touch.current && e.detail) { touch.current=false; e.preventDefault(); e.stopPropagation(); } else pause(); }}>
      {!following && <>
        {stops.length > 1 && <select data-testid="workspace-branch" value="" aria-label={t("jump")} className="max-w-36 rounded-md bg-background px-2 py-1 text-xs"
          onChange={event => {
            const index = Number(event.target.value);
            pause();
            if (go({ index, returns: [] })) setTrail(items => [...items.slice(-29), position]);
          }}>
          <option value="" disabled>{t("jump")}</option>
          {choices}
        </select>}
        {trail.length > 0 && <Button size="icon-sm" variant="ghost" title={t("return")} aria-label={t("return")} data-testid="workspace-return"
          onClick={() => { if (go(trail[trail.length-1])) setTrail(trail.slice(0,-1)); }}><CornerUpLeft /></Button>}
        {(["pen","highlight"] as const).map(tool => <Button key={tool} size="icon-sm" variant={ink === tool ? "secondary" : "ghost"}
          aria-pressed={ink === tool} aria-label={t(tool)} title={t(tool)} data-testid={"workspace-"+tool}
          onClick={() => choose(ink === tool ? null : tool)}>{tool === "pen" ? <Pen /> : <Highlighter />}</Button>)}
        {strokes.length > 0 && <>
          <Button size="icon-sm" variant="ghost" title={t("undo")} aria-label={t("undo")} onClick={() => draw(strokes.slice(0,-1))}><Undo2 /></Button>
          <Button size="icon-sm" variant="ghost" title={t("clear")} aria-label={t("clear")} onClick={() => draw([])}><Eraser /></Button>
        </>}
      </>}
      <WorkshopAudience presentationId={id} onTimerVisibleChange={setTimerVisible} allowFacilitation={!following} />
    </div>
  </>;
}
