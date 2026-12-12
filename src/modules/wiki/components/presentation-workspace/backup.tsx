"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { presentationSnapshotSchema, type PresentationSnapshot } from "../../lib/presentation";
import { clientUUID } from "@/lib/client-uuid";
import { remapConnection } from "../../lib/presentation-connectors";
import { presentationMedia } from "../../lib/presentation-media";
import type { WorkspaceDialogProps } from "./types";

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], {type}));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// A self-contained text worksheet for a cold offline start. No application session,
// network requests or executable content from the board. Edits return as JSON.
function worksheet(snapshot: PresentationSnapshot, save: string, instructions: string) {
  const data = JSON.stringify({snapshot, save, instructions}).replaceAll("<", "\\u003c");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<style>body{max-width:680px;margin:2em auto;padding:1em;font:16px system-ui}textarea,button{box-sizing:border-box;width:100%;padding:1em;margin:.4em 0;font:inherit}button{position:sticky;top:0;background:#163269;color:white}</style>
<h1></h1><p></p><button></button><main></main><script>
const {snapshot,save,instructions}=${data};
document.querySelector("h1").textContent=snapshot.title;
document.querySelector("p").textContent=instructions;
const button=document.querySelector("button");
button.textContent=save;
for(const item of snapshot.elements){
 const key=item.type==="frame"?"label":"text";
 if(typeof item.content[key]!=="string")continue;
 const field=document.createElement("textarea");
 field.maxLength=key==="label"?200:5000;
 field.value=item.content[key];
 field.oninput=()=>{item.content[key]=field.value;delete item.content.runs;delete item.content.paragraphs};
 document.querySelector("main").append(field);
}
button.onclick=()=>{
 const link=document.createElement("a");
 link.href=URL.createObjectURL(new Blob([JSON.stringify(snapshot)],{type:"application/json"}));
 link.download="workspace.json";link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
</script>`;
}

// Yjs keeps tombstones for deleted object IDs. Give recovered objects fresh IDs,
// preserving existing IDs for bookmarks and references on the current board.
function recover(draft: PresentationSnapshot, current: PresentationSnapshot) {
  function mapping(saved: {id:string}[], present: {id:string}[]) {
    const known = new Set(present.map(item => item.id));
    return new Map(saved.map(item => [item.id, known.has(item.id) ? item.id : clientUUID()]));
  }
  const ids = mapping(draft.elements, current.elements);
  const steps = mapping(draft.steps, current.steps);
  const restored = structuredClone(draft);
  for (const element of restored.elements) {
    element.id = ids.get(element.id)!;
    if (element.parentId) element.parentId = ids.get(element.parentId);
    if (element.detailId) element.detailId = ids.get(element.detailId);
    if (element.type === "shape" && element.content.connection) {
      element.content.connection = remapConnection(element.content.connection, id => ids.get(id), {x:0,y:0});
    }
  }
  restored.steps = restored.steps.filter(step => ids.has(step.elementId)).map(step => ({ ...step, id: steps.get(step.id)!, elementId:ids.get(step.elementId)! }));
  return restored;
}

export function BackupDialog({open, onOpenChange, canvas, disabled, dispatch, setSelectedIds}: WorkspaceDialogProps) {
  const t = useTranslations("wiki.presentations.workspace");
  const [draft, setDraft] = useState<PresentationSnapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const current = () => presentationSnapshotSchema.parse(canvas);
  async function load(file?: File) {
    setFailed(false);
    setDraft(null);
    if (!file) return;
    try {
      if (file.size > 20_000_000) throw new Error();
      const next = presentationSnapshotSchema.parse(JSON.parse(await file.text()));
      const media = new Set(presentationMedia(canvas.elements).map(item => item.attachmentId));
      if (presentationMedia(next.elements).some(item => !media.has(item.attachmentId))) throw new Error();
      setDraft(next);
    } catch { setFailed(true); }
  }
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent>
    <DialogTitle>{t("backup")}</DialogTitle>
    <p className="text-sm">{t("offlineHint")}</p>
    <Button variant="outline" onClick={() => download("workspace.json", JSON.stringify(current()), "application/json")}>{t("download")}</Button>
    <Button variant="outline" onClick={() => download("workspace.html", worksheet(current(),t("download"),t("worksheetHint")), "text/html")}>{t("worksheet")}</Button>
    <>
      <label className="text-sm">{t("load")}<input type="file" accept=".json" className="mt-2 block w-full rounded-md border p-2" disabled={disabled}
        onChange={event => void load(event.target.files?.[0])} /></label>
      {failed && <p role="alert" className="text-sm text-destructive">{t("invalid")}</p>}
      {draft && <><p className="text-sm">{t("replace",{title:draft.title, count:draft.elements.length})}</p>
        <Button disabled={disabled} onClick={() => {
          const restored = recover(draft, canvas);
          dispatch({type:"edit", separate:true, at:Date.now(), document:restored, elements:()=>restored.elements, steps:()=>restored.steps});
          setSelectedIds([]);
          onOpenChange(false);
        }}>{t("restore")}</Button></>}
    </>
  </DialogContent></Dialog>;
}
