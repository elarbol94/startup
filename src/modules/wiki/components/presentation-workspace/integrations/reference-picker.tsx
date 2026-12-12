"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ExternalLink, Link2, Search } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { integrationKinds, type IntegrationKind, type IntegrationReference } from "../../../lib/presentation-integration-model";
import { searchPresentationReferences } from "../../../presentation-integration-actions";
import { selectClassName } from "./work-form";

export function ReferencePicker({ presentationId, employees, canInsert, onLink }: {
  presentationId: string;
  employees: boolean;
  canInsert: boolean;
  onLink: (label: string, href: string) => void;
}) {
  const t = useTranslations("wiki.presentations.integrations");
  const [kind, setKind] = useState<IntegrationKind>("document");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<IntegrationReference>();
  const [result, setResult] = useState<{ key: string; references: IntegrationReference[] | null }>();
  const key = `${kind}:${query.trim()}`;
  useEffect(() => {
    let cancelled = false;
    const timeout = setTimeout(() => {
      searchPresentationReferences({ presentationId, kind, query }).then(
        (references) => { if (!cancelled) setResult({ key, references }); },
        () => { if (!cancelled) setResult({ key, references: null }); },
      );
    }, query ? 200 : 0);
    return () => { cancelled = true; clearTimeout(timeout); };
  }, [kind, query, presentationId, key]);

  const references = result?.key === key ? result.references : undefined;
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
      <label className="grid gap-1 text-sm font-medium">{t("recordType")}
        <select className={selectClassName} value={kind} onChange={(event) => {
          setKind(event.target.value as IntegrationKind);
          setSelection(undefined);
        }}>
          {integrationKinds.filter((type) => type !== "employee" || employees).map((type) => <option key={type} value={type}>{t(`records.${type}`)}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm font-medium">{t("search")}
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input className="pl-8" type="search" value={query} maxLength={150} onChange={(event) => { setQuery(event.target.value); setSelection(undefined); }} />
        </div>
      </label>
    </div>
    {!references ? <p role={references === null ? "alert" : "status"} className="py-2 text-sm text-muted-foreground">
      {references === null ? t("loadError") : t("loading")}
    </p> : references.length === 0 ? <p role="status" className="py-2 text-sm text-muted-foreground">{t("noResults")}</p> :
      <ul className="max-h-64 space-y-0.5 overflow-y-auto rounded-md border p-1">
        {references.map((reference) => <li key={reference.href}>
          <button type="button" aria-pressed={selection?.href === reference.href} onClick={() => setSelection(reference)}
            className="grid w-full gap-0.5 rounded px-2.5 py-1.5 text-left text-sm hover:bg-muted aria-pressed:bg-brand-soft aria-pressed:text-brand-ink">
            <span className="font-medium">{reference.title}</span>
            {reference.context && <span className="text-xs text-muted-foreground">{reference.context}</span>}
          </button>
        </li>)}
      </ul>}
    {kind !== "document" && <p className="text-xs text-muted-foreground">{t("referencePrivacy")}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {selection && <a className={buttonVariants({size:"sm",variant:"outline"})} href={selection.href} target="_blank" rel="noopener noreferrer">
        {t("openRecord")} <ExternalLink className="size-3.5" />
      </a>}
      <Button size="sm" disabled={!selection || !canInsert} onClick={() => {
        if (selection) onLink(kind === "document" ? selection.title : t(`records.${kind}`), selection.href);
      }}><Link2 className="size-4" /> {t("insertLink")}</Button>
    </div>
  </div>;
}
