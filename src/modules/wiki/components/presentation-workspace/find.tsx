"use client";
import { useState } from "react";
import { Bookmark } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { presentationElementCaption } from "../../lib/presentation";
import type { WorkspaceDialogProps } from "./types";

export function FindDialog({ presentation, canvas, reveal, open, onOpenChange }: WorkspaceDialogProps) {
  const t = useTranslations("wiki.presentations.workspace");
  const key = "workspace-favorites:" + presentation.id;
  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(key) || "[]")); } catch { return new Set(); }
  });
  const [query, search] = useState("");
  const [only, filter] = useState(false);
  function toggle(id: string) {
    const next = new Set(favorites);
    if (next.has(id)) next.delete(id); else next.add(id);
    setFavorites(next);
    try { localStorage.setItem(key, JSON.stringify([...next])); } catch { /* Session only */ }
  }
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent>
    <DialogTitle>{t("find")}</DialogTitle>
    <Input autoFocus value={query} aria-label={t("find")} placeholder={t("search")} onChange={event => search(event.target.value)} />
    <Button size="sm" variant={only ? "secondary" : "ghost"} aria-pressed={only} onClick={() => filter(!only)}><Bookmark />{t("favorites")}</Button>
    <div className="max-h-[50vh] overflow-y-auto">
      {canvas.elements.map((element, index) => {
        const words = element.type === "image" ? element.content.alt
          : element.type === "video" || element.type === "audio" ? element.content.title
          : element.type === "text" || element.type === "shape" ? element.content.text : presentationElementCaption(element);
        const caption = words?.trim() || t("object", {number:index+1});
        const saved = favorites.has(element.id);
        if ((only && !saved) || !caption.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) return null;
        return <div key={element.id} className="flex items-center border-b">
          <button type="button" className="min-w-0 flex-1 truncate p-2 text-left text-sm hover:bg-muted" onClick={() => { onOpenChange(false); reveal(element); }}>{caption}</button>
          <Button size="icon-xs" variant="ghost" aria-label={t("bookmark")} aria-pressed={saved} onClick={() => toggle(element.id)}><Bookmark fill={saved ? "currentColor" : "none"} /></Button>
        </div>;
      })}
      <p className="hidden py-4 text-sm text-muted-foreground only:block">{t("empty")}</p>
    </div>
  </DialogContent></Dialog>;
}
