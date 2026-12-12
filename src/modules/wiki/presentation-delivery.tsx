import { presentationMedia } from "./lib/presentation-media";
import { withoutPresentationSources } from "./lib/presentation-source";
import { withoutPresentationIntegrationReferences } from "./lib/presentation-integration-visibility";
import fs from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { renderStaticHtml } from "@/lib/render-static-html";
import { db } from "@/db";
import { wikiPresentations, wikiPresentationAccess } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getAttachment, getAttachmentAbsolutePath } from "@/lib/files";
import { parsePresentationCanvas, parsePresentationSteps, normalizeSteps, presentationCameraBounds, presentationDetails, presentationHiddenIds, presentationSceneElements, presentationStopBounds, presentationStops, presentationTour, unionBounds, type PresentationSceneId, type PresentationSnapshot } from "./lib/presentation";
import { PresentationContent } from "./components/presentation-content";
import { presentationSnapshotSchema } from "./lib/presentation";
import { presentationTokenHash } from "./presentation-access";

export const presentationMediaIds = (snapshot: PresentationSnapshot) => new Set(presentationMedia(snapshot.elements).map((ref) => ref.attachmentId));
export function publicPresentation(token: string): PresentationSnapshot | null {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const access = db.select().from(wikiPresentationAccess).where(eq(wikiPresentationAccess.publicTokenHash, presentationTokenHash(token))).get();
  if (!access) return null;
  if (access.publicSnapshotJson !== null) {
    try { return presentationSnapshotSchema.parse(JSON.parse(access.publicSnapshotJson)); }
    catch { return null; }
  }
  const row = db.select().from(wikiPresentations).where(eq(wikiPresentations.id, access.presentationId)).get();
  if (!row) return null;
  const canvas = parsePresentationCanvas(row.elementsJson);
  return withoutPresentationIntegrationReferences(withoutPresentationSources({ ...canvas, title: row.title, steps: normalizeSteps(parsePresentationSteps(row.pathJson), canvas.elements).map((step) => ({ ...step, notes: undefined })) }));
}

export async function offlinePresentationMedia(snapshot: PresentationSnapshot) {
  const urls: Record<string, string> = {};
  let size = 0;
  for (const id of presentationMediaIds(snapshot)) {
    const row = getAttachment(id);
    if (!row || !/^(image|audio|video)\//.test(row.mimeType)) throw new Error("Presentation media unavailable");
    size += row.sizeBytes;
    if (size > 100 * 1024 * 1024) throw new Error("Offline media exceeds 100 MB");
    let bytes = await fs.readFile(getAttachmentAbsolutePath(row.storedName));
    if (row.mimeType === "image/svg+xml" && bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes, { maxOutputLength: 10 * 1024 * 1024 });
    urls[id] = `data:${row.mimeType};base64,${bytes.toString("base64")}`;
  }
  return urls;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!));
export type DeliveryLabels = { previous: string; next: string; overview: string; play: string; pause: string; fullscreen: string; noSteps: string };

/** A complete local-file player. No cookies, application code, network fonts or CDN. */
export function renderPresentationHtml(source: PresentationSnapshot, media: (id: string) => string, labels: DeliveryLabels, locale: string) {
  const snapshot = withoutPresentationIntegrationReferences(source);
  const ordered = [...snapshot.elements.filter((element) => element.type === "frame"), ...snapshot.elements.filter((element) => element.type !== "frame")];
  // The file walks the talk as a clicker does in the player: detail pages on the path are
  // visited where they open, each shown on its own -- never as far-off frames on the overview.
  const { elements } = snapshot;
  const stops = presentationStops(elements, snapshot.steps);
  const tour = presentationTour(elements, stops).map(({ index }) => index);
  const { frameByBox, sceneOf } = presentationDetails(elements);
  const sceneBounds = (scene: PresentationSceneId) => unionBounds(presentationSceneElements(elements, scene).map(presentationCameraBounds)) ?? { x: 0, y: 0, width: 960, height: 540 };
  const outside = (scene: PresentationSceneId) => elements.filter((element) => sceneOf(element.id) !== scene).map((element) => element.id);
  const allBounds = sceneBounds(null);
  const isCamera = (index: number) => !stops[index].step.action || stops[index].step.action === "camera";
  const detailStop = (id: string) => {
    const detail = frameByBox.get(id);
    return detail ? stops.findIndex((stop) => stop.sceneId === detail) : -1;
  };
  const states = stops.map(({ step, stepIndex, sceneId }, index) => {
    const bounds = sceneBounds(sceneId);
    return { scene: sceneId ?? "", bounds: stepIndex === null ? bounds : presentationStopBounds(elements, stops, index) ?? bounds, sceneBounds: bounds,
      hidden: [...presentationHiddenIds(elements, snapshot.steps, stepIndex ?? -1), ...outside(sceneId)],
      duration: step.durationMs ?? snapshot.settings.defaultStepDurationMs, animation: step.animationMs ?? 300,
      detail: isCamera(index) ? detailStop(step.elementId) : -1 };
  });
  // Detail destinations are in the full stop list, including synthetic stops for unauthored pages.
  const targets = elements.map((element) => ({ id: element.id, bounds: presentationCameraBounds(element), detail: detailStop(element.id),
    stop: stops.findIndex(({ step }, index) => step.elementId === element.id && isCamera(index)) }));
  const payload = JSON.stringify({ states, tour, allBounds, baseHidden: outside(null), settings: snapshot.settings, labels, targets }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const body = renderStaticHtml(<div id="scene">{ordered.map((element) => <div key={element.id} data-element={element.id} style={{ position: "absolute", left: element.x, top: element.y, width: element.width, height: element.height, transform: `rotate(${element.rotation}deg)`, backgroundColor: element.background || undefined }}><PresentationContent element={element} mediaUrl={media} /></div>)}</div>);
  return `<!doctype html><html lang="${escapeHtml(locale)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${escapeHtml(snapshot.title)}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif;color:#172033;background:${/^#[a-f\d]{3,8}$/i.test(snapshot.background) ? snapshot.background : "#fff"}}#viewport{position:fixed;inset:0;overflow:hidden;touch-action:none}#scene{position:absolute;transform-origin:0 0}#controls{position:fixed;bottom:12px;left:50%;transform:translateX(-50%);display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap;width:max-content;max-width:96vw;padding:8px;border:1px solid #ccd0da;border-radius:16px;background:#fffffff2}button{padding:8px 10px;border:1px solid #ccd0da;border-radius:6px;background:white;cursor:pointer}button:disabled{opacity:.4;cursor:default}button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid #6366f1}#counter{min-width:60px;text-align:center;font-size:13px}details{font-size:12px}#no-steps{position:fixed;top:12px;left:12px;background:white;padding:10px}[data-element]{transition-property:opacity}video,audio{max-width:100%}@media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style></head><body><main id="viewport" aria-label="${escapeHtml(snapshot.title)}">${body}</main>${!tour.length ? `<p id="no-steps">${escapeHtml(labels.noSteps)}</p>` : ""}<nav id="controls" aria-label="${escapeHtml(snapshot.title)}"><button id="previous">${escapeHtml(labels.previous)}</button><span id="counter" role="status" aria-live="polite"></span><button id="next">${escapeHtml(labels.next)}</button><button id="overview">${escapeHtml(labels.overview)}</button><button id="play">${escapeHtml(labels.play)}</button><button id="fullscreen">${escapeHtml(labels.fullscreen)}</button></nav><script id="presentation-data" type="application/json">${payload}</script><script>
(()=>{"use strict";const d=JSON.parse(document.getElementById('presentation-data').textContent),scene=document.getElementById('scene'),viewport=document.getElementById('viewport'),reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
let index=0,stop=d.tour[0],x=0,y=0,zoom=1,playing=false,timer=null,drag=null,moved=false,downTarget=null,shownScene=null,focus=null,overview=false;
const returns=[];
const button=id=>document.getElementById(id);const transform=()=>{scene.style.transform='translate('+x+'px,'+y+'px) scale('+zoom+')'};
function fit(b,animate=true){zoom=Math.min(innerWidth/(b.width*1.24),(innerHeight-65)/(b.height*1.24));x=innerWidth/2-(b.x+b.width/2)*zoom;y=(innerHeight-65)/2-(b.y+b.height/2)*zoom;scene.style.transition=animate&&!reduced?'transform '+d.settings.cameraTransitionMs+'ms '+(d.settings.cameraEasing==='ease-out-back'?'cubic-bezier(.34,1.56,.64,1)':d.settings.cameraEasing):'none';transform()}
const state=()=>d.states[stop];
const localStops=()=>d.states.flatMap((entry,at)=>entry.scene===state().scene?[at]:[]);
const camera=()=>focus?.bounds||(overview?state()?.sceneBounds:state()?.bounds)||d.allBounds;
function schedule(){
  clearTimeout(timer);
  if(!playing||!state())return;
  timer=setTimeout(()=>{
    if(returns.length)step(1);
    else if(index<d.tour.length-1)showTour(index+1);
    else if(d.settings.loop)showTour(0);
    else toggle(false);
  },state().duration);
}
function toggle(value){playing=value;button('play').textContent=playing?d.labels.pause:d.labels.play;schedule()}
function draw(){
  const current=state();
  const cut=!current||current.scene!==shownScene;
  shownScene=current?.scene??null;
  fit(camera(),!cut);
  const hidden=new Set(current?.hidden??d.baseHidden);
  scene.querySelectorAll('[data-element]').forEach(el=>{
    const hide=hidden.has(el.dataset.element);
    el.style.transitionDuration=(reduced||cut?0:current?.animation??300)+'ms';
    el.style.opacity=hide?'0':'1';
    el.style.pointerEvents=hide?'none':'';
    el.inert=hide;
    if(hide)el.querySelectorAll('audio,video').forEach(media=>media.pause());
  });
  const manual=returns.length>0;
  const shownStops=manual?localStops():d.tour;
  const shownIndex=manual?shownStops.indexOf(stop):index;
  button('counter').textContent=(shownStops.length?shownIndex+1:0)+' / '+shownStops.length;
  button('previous').disabled=!manual&&index<=0;
  button('next').disabled=!manual&&index>=d.tour.length-1;
  button('play').disabled=!d.tour.length;
  schedule();
}
function showStop(next){
  stop=next;
  focus=null;
  overview=false;
  draw();
}
function showTour(next){
  index=Math.max(0,Math.min(next,d.tour.length-1));
  showStop(d.tour[index]);
}
function enterDetail(next){
  returns.push({stop,focus,overview});
  showStop(next);
}
function leaveDetail(){({stop,focus,overview}=returns.pop());draw()}
function step(delta){
  if(!returns.length){showTour(index+delta);return}
  const local=localStops(),next=local[local.indexOf(stop)+delta];
  if(next===undefined){leaveDetail();return}
  stop=next;focus=null;overview=false;
  const detail=state().detail;
  if(delta===1&&detail>=0&&detail!==stop)enterDetail(detail);else draw();
}
function showOverview(){focus=null;overview=true;fit(camera())}
button('previous').onclick=()=>step(-1);button('next').onclick=()=>step(1);button('overview').onclick=()=>{toggle(false);showOverview()};button('play').onclick=()=>{if(!playing&&!returns.length&&index===d.tour.length-1)showTour(0);toggle(!playing)};button('fullscreen').onclick=()=>{const task=document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();task.catch(()=>{})};
document.addEventListener('keydown',event=>{if(event.ctrlKey||event.metaKey||event.altKey||event.target.closest('input,textarea,select,a,button,video,audio,summary'))return;if(['ArrowRight','PageDown',' '].includes(event.key)){event.preventDefault();step(1)}if(['ArrowLeft','PageUp'].includes(event.key)){event.preventDefault();step(-1)}if(event.key==='Home'){event.preventDefault();showOverview()}});
viewport.addEventListener('wheel',event=>{if(event.target.closest('audio,video,details'))return;event.preventDefault();const next=Math.max(.005,Math.min(20,zoom*Math.exp(-event.deltaY*.001)));x=event.clientX-(event.clientX-x)*next/zoom;y=event.clientY-(event.clientY-y)*next/zoom;zoom=next;scene.style.transition='none';transform()},{passive:false});
viewport.addEventListener('pointerdown',event=>{if(event.target.closest('a,audio,video,details'))return;downTarget=event.target;drag={px:event.clientX,py:event.clientY,x,y};moved=false;viewport.setPointerCapture(event.pointerId)});viewport.addEventListener('pointermove',event=>{if(!drag)return;const dx=event.clientX-drag.px,dy=event.clientY-drag.py;if(Math.abs(dx)+Math.abs(dy)>4)moved=true;x=drag.x+dx;y=drag.y+dy;scene.style.transition='none';transform()});viewport.addEventListener('pointerup',()=>{drag=null});viewport.addEventListener('pointercancel',()=>{drag=null});
viewport.addEventListener('click',event=>{
  const source=event.target===viewport&&downTarget?downTarget:event.target;downTarget=null;
  if(moved||source.closest('a,audio,video,details'))return;
  const element=source.closest('[data-element]'),target=element&&d.targets.find(t=>t.id===element.dataset.element);
  if(!target){step(1);return}
  toggle(false);
  if(target.detail>=0){
    if(focus===target)enterDetail(target.detail);else{focus=target;overview=false;fit(camera())}
    return;
  }
  const at=d.tour.indexOf(target.stop);
  if(!returns.length&&at>=0)showTour(at);
  else if(returns.length&&localStops().includes(target.stop))showStop(target.stop);
  else{focus=target;overview=false;fit(camera())}
});
viewport.addEventListener('contextmenu',event=>{
  if(event.target.closest('a,audio,video,details')||(!focus&&!returns.length))return;
  event.preventDefault();
  if(focus){focus=null;fit(camera())}else leaveDetail();
});
addEventListener('resize',()=>fit(camera(),false));showTour(0)})();
</script></body></html>`;
}
