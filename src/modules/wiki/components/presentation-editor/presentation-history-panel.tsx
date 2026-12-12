"use client";
// The revision list of the "Verlauf" dialog: who saved when, and a restore button each.
// Used by presentation-editor.tsx.
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { namePresentationVersion } from "../../presentation-workspace-actions";
import { History, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UserIdentity } from "@/components/user-identity";
import type { PresentationRevisionItem } from "../../presentation-queries";

export function PresentationHistoryPanel({ id, flush, revisions, readOnly, restoring, onRestore }: {
  id: string; flush: () => Promise<boolean>;
  revisions: PresentationRevisionItem[];
  readOnly: boolean;
  restoring: string | null;
  onRestore: (revisionId: string) => Promise<void>;
}) {
  const t = useTranslations("wiki");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const format = useFormatter();
  return (
    <section className="mt-5 border-t pt-4">
      <h2 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
        <History className="size-3.5" />{t("presentations.history")}
      </h2>
      {!readOnly && <form className="my-3 flex gap-2" onSubmit={async event => {
        event.preventDefault();
        if (busy || !label.trim()) return;
        setBusy(true);
        try {
          if (!await flush()) return;
          await namePresentationVersion(id, label);
          setLabel(""); router.refresh();
          toast.success(t("presentations.workspace.saved"));
        } catch { toast.error(t("presentations.workspace.failed")); } finally { setBusy(false); }
      }}>
        <Input maxLength={100} disabled={busy} placeholder={t("presentations.workspace.version")} aria-label={t("presentations.workspace.version")} value={label} onChange={event => setLabel(event.target.value)} />
        <Button type="submit" disabled={busy || !label.trim()}>{t("presentations.workspace.checkpoint")}</Button>
      </form>}
      {revisions.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">{t("presentations.noRevisions")}</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {revisions.map((revision) => (
            <li key={revision.id} className="flex items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-xs">
              <span className="min-w-0 flex-1">
                {revision.label && <strong className="block truncate">{revision.label}</strong>}
                <span className="block truncate">{format.dateTime(revision.createdAt, { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Vienna" })}</span>
                <span className="block truncate text-muted-foreground"><UserIdentity userId={revision.createdBy} name={revision.createdByName} compact /></span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={readOnly || restoring !== null}
                onClick={() => onRestore(revision.id)}
              >
                {restoring === revision.id ? <Loader2 className="size-3.5 animate-spin" /> : t("presentations.restore")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
