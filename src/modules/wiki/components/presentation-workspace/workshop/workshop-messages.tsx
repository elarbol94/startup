"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { MAX_WORKSHOP_MESSAGE, type WorkshopMessageKind, type WorkshopState } from "../../../presentation-workshop-model";
import { WorkshopContributionForm } from "./workshop-contribution";
import type { WorkshopConnection } from "./use-workshop";

export function WorkshopMessages({ state, workshop, facilitator }: {
  state: WorkshopState;
  workshop: WorkshopConnection;
  facilitator: boolean;
}) {
  const t = useTranslations("wiki.presentations.workshopTools");
  const [kind, setKind] = useState<WorkshopMessageKind>("question");
  const messages = state.messages.filter((message) => facilitator || message.mine);
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground">{t("messagePrivacy")}</p>
      <label className="grid gap-1 font-medium">
        <span>{t("messageType")}</span>
        <select value={kind} disabled={workshop.pending} className="w-fit rounded-md border bg-background px-2 py-1.5 font-normal"
          onChange={(event) => setKind(event.target.value === "feedback" ? "feedback" : "question")}>
          <option value="question">{t("question")}</option>
          <option value="feedback">{t("feedback")}</option>
        </select>
      </label>
      <WorkshopContributionForm label={t("messageLabel")} submitLabel={t("sendMessage")} maxLength={MAX_WORKSHOP_MESSAGE} pending={workshop.pending} submissionScope={kind}
        onSubmit={(id, body) => workshop.send({ action: "submitMessage", id, kind, body })} />
      {messages.length > 0 ? (
        <ul className="space-y-2" aria-label={t(facilitator ? "messages" : "myMessages")}>
          {messages.map((message) => (
            <li key={message.id} className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-baseline gap-2 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{t(message.kind)}</span>
                {facilitator && message.authorName && <span className="wrap-break-word">{message.authorName}</span>}
                {message.reviewed && <span>{t("reviewed")}</span>}
              </div>
              <p className="whitespace-pre-wrap wrap-break-word">{message.body}</p>
              {facilitator && (
                <Button type="button" className="whitespace-normal" variant="outline" size="sm" disabled={workshop.pending}
                  onClick={() => void workshop.send({ action: "reviewMessage", id: message.id, reviewed: !message.reviewed })}>
                  {t(message.reviewed ? "reopenMessage" : "reviewMessage")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-muted-foreground">{t("noMessages")}</p>}
    </div>
  );
}
