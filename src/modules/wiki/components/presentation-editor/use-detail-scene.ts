// The editor's view into one scene: the overview, or one detail page an element opens. Only
// that scene is drawn and its stops listed; everything else stays on the canvas untouched.
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useStore } from "@xyflow/react";
import { createId } from "@paralleldrive/cuid2";
import type { ReactFlowInstance } from "@xyflow/react";
import {
  PRESENTATION_CAMERA_PADDING, PRESENTATION_STEP_LIMIT, createPresentationDetail, isPresentationElementLocked, normalizeSteps,
  presentationCameraBounds, presentationDetailRemoval, presentationDetails, presentationSceneElements, presentationSceneSteps,
  presentationSceneTrail, removePresentationDetail, unionBounds, type PresentationCanvasAction, type PresentationElement,
  type PresentationSceneId, type PresentationStep,
} from "../../lib/presentation";
import { nextDetailFrameBounds } from "../../lib/presentation-details";
import { wikiSectionLayout, type WikiOutlineSection } from "../../lib/presentation-wiki-import";
import type { PresentationNode } from "../presentation-canvas";

const CAMERA_DURATION = 700;

export function useDetailScene({ elements, steps, dispatch, ready, disabled, setSelectedIds, reactFlow }: {
  elements: PresentationElement[];
  steps: PresentationStep[];
  dispatch: (action: PresentationCanvasAction) => void;
  ready: boolean;
  disabled: boolean;
  setSelectedIds: (ids: string[]) => void;
  reactFlow: ReactFlowInstance<PresentationNode>;
}) {
  const t = useTranslations("wiki.presentations.details");
  const query = useSearchParams();
  const requested = query.get("scene");
  const engine = useStore(state => state.panZoom);
  const viewportReady = useStore(state => state.width > 0 && state.height > 0);
  const camera = useRef<{ sceneId: PresentationSceneId; engine: typeof engine } | null>(null);
  // URL state survives reload without sharing the author's camera with other editors.
  const setRequested = useCallback((scene: PresentationSceneId) => {
    const url = new URL(window.location.href);
    if (scene) url.searchParams.set("scene", scene); else url.searchParams.delete("scene");
    url.searchParams.delete("element");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  const details = presentationDetails(elements);
  // A page deleted under the author (undo, a collaborator) drops them back to the overview.
  const sceneId = requested && details.boxByFrame.has(requested) ? requested : null;
  const sceneElements = useMemo(() => presentationSceneElements(elements, sceneId), [elements, sceneId]);
  const sceneSteps = useMemo(() => presentationSceneSteps(elements, steps, sceneId), [elements, steps, sceneId]);
  const trail = useMemo(() => presentationSceneTrail(elements, sceneId), [elements, sceneId]);

  const pendingFly = useRef(0);
  useEffect(() => () => cancelAnimationFrame(pendingFly.current), []);
  /** Waits two frames: the scene's nodes replace the old ones before the camera moves. */
  const fly = useCallback((bounds: { x: number; y: number; width: number; height: number }, padding = PRESENTATION_CAMERA_PADDING, duration = CAMERA_DURATION) => {
    cancelAnimationFrame(pendingFly.current);
    pendingFly.current = requestAnimationFrame(() => {
      pendingFly.current = requestAnimationFrame(() => void reactFlow.fitBounds(bounds, { padding, duration }));
    });
  }, [reactFlow]);

  // React Flow's initial fit can race scene changes and cached viewport controllers.
  // Restore once per scene/controller, after the canvas has a real size.
  useEffect(() => {
    if (!ready || !engine || !viewportReady || query.has("element")) return;
    if (camera.current?.sceneId === sceneId && camera.current.engine === engine) return;
    camera.current = { sceneId, engine };
    const first = sceneSteps.find(step => !step.action || step.action === "camera");
    const target = elements.find(element => element.id === sceneId)
      ?? sceneElements.find(element => element.id === first?.elementId)
      ?? sceneElements.find(element => element.type === "frame" && !element.content.isGroup && !element.parentId);
    const bounds = target ? presentationCameraBounds(target) : unionBounds(sceneElements.map(presentationCameraBounds));
    if (bounds) fly(bounds, PRESENTATION_CAMERA_PADDING, 0);
  }, [elements, engine, fly, query, ready, sceneElements, sceneId, sceneSteps, viewportReady]);

  const show = useCallback((scene: PresentationSceneId, focus?: PresentationElement) => {
    camera.current = { sceneId: scene, engine };
    setSelectedIds(focus && scene === null ? [focus.id] : []);
    setRequested(scene);
    if (focus) fly(presentationCameraBounds(focus), scene === null || focus.type !== "frame" ? 1.2 : PRESENTATION_CAMERA_PADDING);
  }, [engine, fly, setRequested, setSelectedIds]);

  const canCreate = useCallback((boxId: string) => !disabled && elements.length < 500 && steps.length < PRESENTATION_STEP_LIMIT
    && !isPresentationElementLocked(elements, boxId), [disabled, elements, steps.length]);

  /** Opens the detail page of `boxId`, creating it (with one stop on it) the first time. */
  const open = useCallback((boxId: string) => {
    const box = elements.find((element) => element.id === boxId);
    if (!box) return;
    const existing = details.frameByBox.get(boxId);
    const frame = existing ? elements.find((element) => element.id === existing) : undefined;
    if (frame) { show(frame.id, frame); return; }
    if (!canCreate(boxId)) return;
    const frameId = createId(), stepId = createId(), bounds = nextDetailFrameBounds(elements);
    dispatch({ type: "edit", at: Date.now(), separate: true,
      elements: (current, path) => path.length < PRESENTATION_STEP_LIMIT ? createPresentationDetail(current, boxId, frameId) : current,
      steps: (current, next) => next.some((element) => element.id === frameId) ? [...current, { id: stepId, elementId: frameId }] : current });
    setSelectedIds([]);
    camera.current = { sceneId: frameId, engine };
    setRequested(frameId);
    fly(bounds);
  }, [canCreate, details, dispatch, elements, engine, fly, setRequested, setSelectedIds, show]);

  /** Back to the scene around the open page, looking at the element that opens it. */
  const close = useCallback(() => {
    const current = trail.at(-1);
    if (current) show(trail.at(-2)?.frame.id ?? null, current.box);
  }, [show, trail]);

  /** Shows whichever scene holds `id`, e.g. for a link to an element on a detail page. */
  const reveal = useCallback((id: string) => {
    const scene = details.sceneOf(id);
    camera.current = { sceneId: scene, engine };
    setRequested(scene);
  }, [details, engine, setRequested]);

  const canRemove = useCallback((boxId: string) => !disabled && presentationDetailRemoval(elements, boxId) !== null, [disabled, elements]);
  const remove = useCallback((boxId: string) => {
    if (disabled) return;
    const removed = presentationDetailRemoval(elements, boxId);
    if (!removed || (removed.size > 0 && !window.confirm(t("confirmRemove")))) return;
    dispatch({ type: "edit", at: Date.now(), separate: true,
      elements: (current) => removePresentationDetail(current, boxId, removed),
      steps: (current, next) => removed.size ? normalizeSteps(current, next) : current });
    if (sceneId && removed.has(sceneId)) setRequested(details.sceneOf(boxId));
  }, [details, disabled, dispatch, elements, sceneId, setRequested, t]);

  /** Fills the open page with one wiki section, below whatever it already holds. */
  const importSection = useCallback((section: WikiOutlineSection) => {
    const frame = trail.at(-1)?.frame;
    if (disabled || !frame || isPresentationElementLocked(elements, frame.id)) return;
    const layout = wikiSectionLayout(section, frame, sceneElements, () => createId());
    if (!layout || elements.length + layout.added.length > 500) {
      toast.error(t("importLimit"));
      return;
    }
    const { added, height } = layout;
    dispatch({ type: "edit", at: Date.now(), separate: true, elements: current => [
      ...current.map(element => element.id === frame.id ? { ...element, height } : element), ...added,
    ] });
    setSelectedIds(added.map(element => element.id));
    if (height !== frame.height) fly(presentationCameraBounds({ ...frame, height }));
  }, [disabled, dispatch, elements, fly, sceneElements, setSelectedIds, t, trail]);

  return { sceneId, elements: sceneElements, steps: sceneSteps, trail, frameByBox: details.frameByBox, canCreate, canRemove, open, close, show, reveal, remove, importSection };
}
