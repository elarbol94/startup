"use client";
// Edits of the selected presentation elements: delete (with their steps), duplicate, z-order
// and copying/pasting an element's format. Used by presentation-editor.tsx.
import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import type { useTranslations } from "next-intl";
import { createId } from "@paralleldrive/cuid2";
import { toast } from "sonner";
import { copyPresentationFormat, pastePresentationFormat, type PresentationFormat } from "../../lib/presentation-format";
import { mutableSelection, selectionRoots } from "../../lib/presentation-interactions";
import { duplicatePresentationTree, isPresentationElementLocked, PRESENTATION_STEP_LIMIT, presentationDescendants, reorderElement, smartDuplicateOffset, type PresentationCanvasAction, type PresentationElement } from "../../lib/presentation";
import { isSectionFrame, presentationRemovalSet, removePresentationElements } from "../../lib/presentation-frames";
import { frameInsertionEdit } from "./use-presentation-frames";

export function usePresentationSelectionEdits({
  elements, stepCount, dispatch, disabled, t, commitElements, selection, formatClipboard, setFormatClipboard, setSelectedIds,
}: {
  elements: PresentationElement[];
  stepCount: number;
  dispatch: (action: PresentationCanvasAction) => void;
  disabled: boolean;
  t: ReturnType<typeof useTranslations<"wiki">>;
  commitElements: (update: (current: PresentationElement[]) => PresentationElement[]) => void;
  selection: PresentationElement[];
  formatClipboard: PresentationFormat | null;
  setFormatClipboard: Dispatch<SetStateAction<PresentationFormat | null>>;
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
}) {
  /** Deleting takes the steps that pointed at the gone elements with it. A section frame
   * goes alone: its members stay where they are and are released to its parent. */
  const deleteSelection = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      const removed = presentationRemovalSet(elements, ids);
      // One action, so deleting an element and the stops that pointed at it is one undo.
      dispatch({
        type: "edit",
        at: Date.now(),
        separate: true,
        elements: (current) => removePresentationElements(current, removed),
        steps: (current) => {
          const next = current.filter((step) => !removed.has(step.elementId));
          return next.length === current.length ? current : next;
        },
      });
      setSelectedIds((current) => current.filter((id) => !removed.has(id)));
    },
    [elements, dispatch, setSelectedIds],
  );

  /** The last Ctrl+D, so duplicating its moved copies repeats that move. */
  const lastDuplicate = useRef<{ sources: string[]; copies: string[] } | null>(null);
  const duplicateSelection = useCallback(
    (ids: string[]) => {
      if (disabled || !mutableSelection(elements, ids)) return;
      const rootIds = selectionRoots(elements, ids).map(element => element.id);
      const roots = new Set(rootIds);
      const included = presentationDescendants(elements, roots);
      if (elements.length + included.size > 500) { toast.error(t("presentations.elementLimit")); return; }
      const source = elements.filter((element) => included.has(element.id));
      if (stepCount + source.filter(isSectionFrame).length > PRESENTATION_STEP_LIMIT) { toast.error(t("presentations.stepLimit")); return; }
      const offset = smartDuplicateOffset(elements, rootIds, lastDuplicate.current);
      // Ids are minted here rather than inside the update, which has to stay pure.
      const copies = new Map([...included].map((id) => [id, createId()]));
      const added = source.map((element) => ({ ...element, id: copies.get(element.id)! }));
      dispatch(frameInsertionEdit(added, current => duplicatePresentationTree(current, roots, copies, offset), t));
      const copyIds = rootIds.map((id) => copies.get(id)!);
      lastDuplicate.current = { sources: rootIds, copies: copyIds };
      setSelectedIds(copyIds);
    },
    [disabled, dispatch, elements, stepCount, t, setSelectedIds],
  );

  const reorderSelected = useCallback(
    (id: string, to: "front" | "back") => {
      commitElements((current) => reorderElement(current, id, to));
    },
    [commitElements],
  );

  const copyObjectFormat = useCallback(() => {
    if (selection.length !== 1) { toast.info(t("presentations.format.selectSource")); return; }
    setFormatClipboard(copyPresentationFormat(selection[0]));
    toast.success(t("presentations.format.copied"));
  }, [selection, t, setFormatClipboard]);
  const pasteObjectFormat = useCallback(() => {
    if (disabled) return;
    const format = formatClipboard;
    if (!format) { toast.info(t("presentations.format.empty")); return; }
    const compatible = selection.filter(e => e.type === format.type && !isPresentationElementLocked(elements, e.id));
    if (!compatible.length) { toast.info(t("presentations.format.selectTarget")); return; }
    const ids = new Set(compatible.map(e => e.id));
    dispatch({ type: "edit", at: Date.now(), separate: true, elements: current => pastePresentationFormat(current, ids, format) });
    toast.success(t("presentations.format.pasted", { count: compatible.length }));
  }, [disabled, dispatch, elements, selection, t, formatClipboard]);

  return { deleteSelection, duplicateSelection, reorderSelected, copyObjectFormat, pasteObjectFormat };
}
