"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { MessagesSquareIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { WorkspaceDialogProps } from "./types";
import { useWorkshop, type WorkshopConnection } from "./workshop/use-workshop";
import { WorkshopMessages } from "./workshop/workshop-messages";
import { WorkshopBrainstorm, WorkshopVoting } from "./workshop/workshop-rounds";
import { useTimerDisplay, WorkshopTimerPanel } from "./workshop/workshop-timer";

function WorkshopContent({ workshop, allowFacilitation, setRoundId, portalContainer, importIdeas }: {
  importIdeas?: ReactNode;
  workshop: WorkshopConnection;
  allowFacilitation: boolean;
  setRoundId: (id: string | null) => void;
  portalContainer?: HTMLElement | null;
}) {
  const t = useTranslations("wiki.presentations.workshopTools");
  const { state, loadError, commandError } = workshop;
  const facilitator = allowFacilitation && Boolean(state?.canFacilitate);
  const roundProps = state && { state, workshop, facilitator, onRoundChange: setRoundId };
  return (
    <DialogContent portalContainer={portalContainer ?? undefined} className="sm:max-w-2xl" data-testid="workshop-dialog">
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("description")}</DialogDescription>
      </DialogHeader>
      {loadError && <p role="status" className="rounded-md border bg-muted/40 p-2 text-muted-foreground">{t(`error.${loadError}`)}</p>}
      {commandError && commandError !== loadError && <p role="alert" className="rounded-md border border-destructive/40 p-2 text-destructive">{t(`error.${commandError}`)}</p>}
      {state && roundProps ? (
        <Tabs defaultValue="timer">
          <TabsList aria-label={t("title")} variant="line">
            <TabsTrigger value="timer">{t("timer")}</TabsTrigger>
            <TabsTrigger value="brainstorm">{t("brainstorm")}</TabsTrigger>
            <TabsTrigger value="voting">{t("voting")}</TabsTrigger>
            <TabsTrigger value="messages">{t("messages")}</TabsTrigger>
          </TabsList>
          <TabsContent value="timer" className="pt-2"><WorkshopTimerPanel workshop={workshop} facilitator={facilitator} /></TabsContent>
          <TabsContent value="brainstorm" className="pt-2"><WorkshopBrainstorm {...roundProps} />{importIdeas}</TabsContent>
          <TabsContent value="voting" className="pt-2"><WorkshopVoting {...roundProps} /></TabsContent>
          <TabsContent value="messages" className="pt-2"><WorkshopMessages {...roundProps} /></TabsContent>
        </Tabs>
      ) : !loadError && <p role="status" className="text-muted-foreground">{t("loading")}</p>}
    </DialogContent>
  );
}

export function WorkshopDialog({ presentation, open, onOpenChange, addIdeas }: WorkspaceDialogProps & { addIdeas?: (ideas:string[]) => boolean }) {
  const t = useTranslations("wiki.presentations.workspace");
  const [roundId, setRoundId] = useState<string | null>(null);
  const workshop = useWorkshop(presentation.id, open, roundId, false);
  const round = workshop.state?.round;
  const importIdeas = addIdeas && workshop.state?.canFacilitate && round && round.phase !== "collecting" && round.ideas.length > 0 &&
    <Button className="mt-3" size="sm" onClick={() => {
      if (addIdeas(round.ideas.map(idea => idea.body))) onOpenChange(false);
    }}>{t("importIdeas",{count:round.ideas.length})}</Button>;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <WorkshopContent workshop={workshop} allowFacilitation setRoundId={setRoundId} importIdeas={importIdeas} />
    </Dialog>
  );
}

export function WorkshopAudience({ presentationId, allowFacilitation = false, onTimerVisibleChange }: {
  presentationId: string;
  allowFacilitation?: boolean;
  onTimerVisibleChange?: (visible: boolean) => void;
}) {
  const t = useTranslations("wiki.presentations.workshopTools");
  const [open, setOpen] = useState(false);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const [roundId, setRoundId] = useState<string | null>(null);
  const workshop = useWorkshop(presentationId, open, roundId, true);
  const { value, phase } = useTimerDisplay(workshop.summary, workshop.receivedAt);
  const timerVisible = phase !== "inactive";
  useEffect(() => { onTimerVisibleChange?.(timerVisible); }, [onTimerVisibleChange, timerVisible]);
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (next) {
        const fullscreen = document.fullscreenElement;
        setPortalContainer(fullscreen instanceof HTMLElement ? fullscreen : null);
      }
      setOpen(next);
    }}>
      <DialogTrigger render={<Button type="button" variant="ghost" size="sm" data-testid="workshop-audience" aria-label={t("title")} title={t("title")} />}>
        <MessagesSquareIcon />
        {timerVisible && <span role="timer" data-testid="workshop-timer-badge" className="font-mono tabular-nums">
          <span className="sr-only">{t(`timerState.${phase}`)} </span>{value}
        </span>}
      </DialogTrigger>
      <WorkshopContent workshop={workshop} allowFacilitation={allowFacilitation} setRoundId={setRoundId} portalContainer={portalContainer ?? undefined} />
    </Dialog>
  );
}
