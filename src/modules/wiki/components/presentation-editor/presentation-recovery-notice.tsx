"use client";

import { useTranslations } from "next-intl";
import * as Y from "yjs";
import { Button } from "@/components/ui/button";
import { decode, presentationJSON } from "../../collaboration/codec";
import type { CollaborationClient } from "../../collaboration/provider";

function downloadDraft(update: string) {
  const doc = new Y.Doc();
  let contents: string;
  try {
    Y.applyUpdate(doc, decode(update));
    contents = JSON.stringify({ ...presentationJSON(doc), update }, null, 2);
  } catch {
    contents = JSON.stringify({ update });
  } finally {
    doc.destroy();
  }
  const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "presentation-draft.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PresentationRecoveryNotice({ collaboration }: { collaboration: CollaborationClient }) {
  const t = useTranslations("wiki.presentations");
  const { hasRejectedChanges, rejectedDrafts } = collaboration;
  if (!rejectedDrafts.size) return null;
  return <div role="alert" className="flex flex-wrap items-center gap-2 border-b bg-destructive/10 px-3 py-2 text-sm" data-testid="presentation-recovery">
    <span className="flex-1">{t(hasRejectedChanges ? "rejectedChanges" : "rejectedDraftAvailable")}</span>
    {[...rejectedDrafts].map(([key, update], index) => <div key={key} className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => downloadDraft(update)}>{t("downloadRejectedDraft", { number: rejectedDrafts.size > 1 ? index + 1 : 0 })}</Button>
      {!hasRejectedChanges && <Button type="button" variant="outline" size="sm" onClick={() => {
        if (window.confirm(t("discardRejectedDraftConfirm"))) collaboration.discardRejectedDraft(key);
      }}>{t("discardRejectedDraft")}</Button>}
    </div>)}
    {hasRejectedChanges && <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>{t("reopenSavedVersion")}</Button>}
  </div>;
}
