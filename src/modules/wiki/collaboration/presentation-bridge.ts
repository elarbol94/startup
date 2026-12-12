import * as Y from "yjs";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { presentationCanvasReducer, presentationSnapshotSchema, type PresentationCanvasAction, type PresentationCanvasState } from "../lib/presentation";
import { LOCAL, patchPresentation, presentationJSON } from "./codec";
import { presentationValuesEqual } from "../lib/presentation-merge";
import type { CollaborationClient } from "./provider";

const snapshotOf = (state: PresentationCanvasState) => ({ elements: state.elements, steps: state.steps, title: state.title, settings: state.settings, background: state.background });
/** Keeps the old object of every unchanged item, so the canvas re-renders only what changed. */
function keepUnchanged<T extends { id: string }>(old: T[], fresh: T[]) {
  const byId = new Map(old.map(item => [item.id, item]));
  return fresh.map(item => { const before = byId.get(item.id); return before && presentationValuesEqual(before, item) ? before : item; });
}

/** Imperative adapter between canvas gestures and the external shared document. */
export class PresentationBridge {
  private state: PresentationCanvasState;
  undo: Y.UndoManager | null = null;
  private gestureChanged = false;
  constructor(private provider: CollaborationClient | null, initial: PresentationCanvasState, private notify: (action: PresentationCanvasAction) => void, private onInvalid?: () => void) { this.state = initial; }
  connect = () => {
    if (!this.provider) return () => {};
    const doc = this.provider.doc;
    this.undo = new Y.UndoManager(doc, {
      trackedOrigins: new Set([LOCAL, ySyncPluginKey]),
      // Mounting a rich-text view may normalize its shared representation without
      // changing the presentation. Those transactions are not author edits.
      captureTransaction: transaction => transaction.origin !== ySyncPluginKey
        || !presentationValuesEqual(this.state.elements, presentationJSON(doc).elements),
    });
    doc.on("afterTransaction", this.onTransaction);
    this.sync();
    return () => { doc.off("afterTransaction", this.onTransaction); this.undo?.destroy(); this.undo = null; };
  };
  // Every server round trip applies an update, usually an empty one; only a change can
  // alter the presentation, so the others skip re-reading the whole document.
  private onTransaction = (transaction: Y.Transaction) => {
    if (!transaction.changed.size && !transaction.deleteSet.clients.size) return;
    this.sync();
  };
  /** The document as last read, so a local edit does not read it twice. */
  private lastRead: ReturnType<typeof presentationJSON> | null = null;
  private read(base: PresentationCanvasState) {
    const snapshot = presentationJSON(this.provider!.doc);
    this.lastRead = { ...snapshot, elements: keepUnchanged(base.elements, snapshot.elements), steps: keepUnchanged(base.steps, snapshot.steps),
      settings: presentationValuesEqual(base.settings, snapshot.settings) ? base.settings : snapshot.settings };
    return this.lastRead;
  }
  private sync = () => {
    if (!this.provider) return;
    const snapshot = this.read(this.state);
    if (presentationValuesEqual(snapshotOf(this.state), snapshot)) return;
    this.state = { ...this.state, ...snapshot, dirty: false, failed: false };
    this.notify({ type: "shared", snapshot });
  };
  /** The canvas as the bridge knows it right now, which can be ahead of React's last render. */
  current = () => this.state;
  cancelGesture = () => {
    if (!this.state.gestureActive) return false;
    if (this.gestureChanged) { this.dispatch({ type: "undo" }); this.undo?.clear(false, true); }
    this.dispatch({ type: "gesture-end" });
    return true;
  };
  dispatch = (action: PresentationCanvasAction) => {
    if (this.provider && action.type === "undo") { this.undo?.undo(); return; }
    if (this.provider && action.type === "redo") { this.undo?.redo(); return; }
    if (action.type === "reset") { this.undo?.clear(); this.gestureChanged = false; if (this.undo) this.undo.captureTimeout = 500; }
    if (action.type === "gesture-start") { this.gestureChanged = false; this.undo?.stopCapturing(); if (this.undo) this.undo.captureTimeout = Number.POSITIVE_INFINITY; }
    if (action.type === "gesture-end") { this.undo?.stopCapturing(); if (this.undo) this.undo.captureTimeout = 500; }
    if (action.type === "edit" && action.separate) this.undo?.stopCapturing();
    const previous = this.state;
    const next = presentationCanvasReducer(previous, action);
    if (next === previous) return;
    const canvasEdit = action.type === "edit" || action.type === "touch" || action.type === "geometry";
    const snapshotChanged = canvasEdit && !presentationValuesEqual(snapshotOf(previous), snapshotOf(next));
    if (snapshotChanged && !presentationSnapshotSchema.safeParse(snapshotOf(next)).success) {
      this.onInvalid?.();
      return;
    }
    if (previous.gestureActive && snapshotChanged && action.type !== "touch") this.gestureChanged = true;
    this.state = next;
    if (this.provider && snapshotChanged) {
      this.lastRead = null;
      // The patch's afterTransaction runs sync(), which reads the document already.
      patchPresentation(this.provider.doc, previous, next);
      const snapshot = this.lastRead ?? this.read(next);
      this.state = { ...next, ...snapshot, dirty: false, failed: false };
      this.notify({ type: "shared", snapshot, guides: next.guides });
      if (action.type === "edit" && action.separate) this.undo?.stopCapturing();
    } else this.notify(action);
  };
}
