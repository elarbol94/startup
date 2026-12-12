"use client";

import { useMemo, useState } from "react";
import { createId } from "@paralleldrive/cuid2";
import { useTranslations } from "next-intl";
import {
  ArrowDown, ArrowRight, ChevronDown, Circle, ClipboardPaste, Columns3, GitBranch, GitFork, Grid2X2,
  ListTree, MoveRight, Network, Palette, PanelTop, StickyNote, Workflow,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import {
  BOARD_ELEMENT_LIMIT, STICKY_SIZE, boardBranchIndex, boardColors, boardPasteLines, boardSceneParent, collapsedBoardIds,
  isBoardTopic, openBoardPoint, type BoardColor, type BoardPoint,
} from "../../lib/presentation-board";
import {
  boardParentFilter, collapseBoardBranch, connectBoardElements, insertBoardCards, insertBoardTopic, recolorBoardCards,
} from "../../lib/presentation-board-edits";
import { boardLayouts, boardTargets, createBoardPath, tidyBoard, type BoardLayout } from "../../lib/presentation-board-layout";
import { isPresentationElementLocked, presentationCameraBounds, presentationSceneElements, unionBounds, type PresentationCanvasAction, type PresentationElement } from "../../lib/presentation";
import type { WorkspaceProps } from "./types";

const layoutIcons = { grid: Grid2X2, mindmap: Network, tree: ListTree, process: Workflow, timeline: MoveRight, circular: Circle, kanban: Columns3 };
const noHiddenElements = new Set<string>();
type Edit = Extract<PresentationCanvasAction, { type: "edit" }>;

function dispatchBoardEdit(dispatch: WorkspaceProps["dispatch"], patch: Pick<Edit, "elements" | "steps">) {
  dispatch({ type: "edit", at: Date.now(), separate: true, ...patch });
}

export function useBoardTools(props: WorkspaceProps, active: boolean) {
  const t = useTranslations("wiki.presentations.board");
  const { canvas, sceneId, selectedIds } = props;
  const reveal = props.revealAtZoom ?? props.reveal;
  const [color, setColor] = useState<BoardColor>("sun");
  const [pasteOpen, setPasteOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const { getCanvas } = props;
  const scene = useMemo(() => active ? presentationSceneElements(canvas.elements, sceneId) : [], [active, canvas.elements, sceneId]);
  const branch = useMemo(() => boardBranchIndex(active ? canvas.elements : []), [active, canvas.elements]);
  const hiddenIds = useMemo(() => active ? collapsedBoardIds(canvas.elements) : noHiddenElements, [active, canvas.elements]);
  const disabled = !active || props.disabled || boardSceneParent(canvas.elements, sceneId) === null;
  const visibleSelection = selectedIds.filter(id => !hiddenIds.has(id));
  const selected = active ? boardTargets(canvas.elements, sceneId, visibleSelection) : [];
  const topic = selected.length === 1 && isBoardTopic(selected[0]) ? selected[0] : undefined;
  const canEditTopic = Boolean(topic && !isPresentationElementLocked(canvas.elements, topic.id));
  const tidyTargets = !active ? [] : visibleSelection.length ? selected : boardTargets(canvas.elements, sceneId, visibleSelection, true);
  const hasTidyTargets = tidyTargets.length > 1 || tidyTargets.some(element => (branch.children.get(element.id)?.length ?? 0) > 0);
  const topicId = topic?.id;
  const eligible = !disabled && canEditTopic && topicId ? boardParentFilter(canvas.elements, sceneId, topicId, branch) : null;
  const moveTargets = eligible ? scene.filter(element => !hiddenIds.has(element.id) && eligible(element.id)) : [];
  const atLimit = canvas.elements.length >= BOARD_ELEMENT_LIMIT;
  const lines = pasteOpen ? boardPasteLines(draft) : [];
  const focusCanvas = () => getCanvas()?.focus({ preventScroll: true });

  const edit = (transform: (elements: PresentationElement[]) => PresentationElement[]) => {
    const next = transform(canvas.elements);
    if (canvas.elements === next || (next.length === canvas.elements.length && !next.some((element, index) => element !== canvas.elements[index]))) return null;
    dispatchBoardEdit(props.dispatch, { elements: transform });
    return next;
  };

  const addCard = (point: BoardPoint) => {
    if (disabled) return;
    if (atLimit) { toast.error(t("elementLimit")); return; }
    const id = createId();
    const next = edit(elements => insertBoardCards(elements, sceneId, [{ id, text: t("newSticky") }], point, color));
    if (!next) return;
    props.setSelectedIds([id]);
    reveal(next.find(element => element.id === id)!);
    props.editText(id);
  };

  const addTopic = (mode?: "child" | "sibling") => {
    if (disabled || (mode && (!topic || !canEditTopic))) return false;
    const needsLink = mode === "child" || (mode === "sibling" && Boolean(topic && branch.parents.has(topic.id)));
    if (canvas.elements.length + (needsLink ? 2 : 1) > BOARD_ELEMENT_LIMIT) { toast.error(t("elementLimit")); return false; }
    const id = createId(), linkId = createId();
    const point = props.viewportCenter();
    const reference = mode && topic ? { id: topic.id, mode } : undefined;
    const next = edit(elements => insertBoardTopic(elements, sceneId, { id, linkId, text: t("newTopic") }, point, reference));
    if (!next) return false;
    props.setSelectedIds([id]);
    reveal(next.find(element => element.id === id)!);
    props.editText(id);
    return true;
  };

  const pasteLines = (raw: string) => {
    if (disabled || !raw.trim()) return false;
    if (raw.trimStart().startsWith("{") && raw.includes('"management-presentation"')) return false;
    const text = boardPasteLines(raw);
    if (text.some(line => line.length > 5000)) { toast.error(t("ideaTooLong")); return true; }
    if (canvas.elements.length + text.length > BOARD_ELEMENT_LIMIT) { toast.error(t("elementLimit")); return true; }
    const cards = text.map(line => ({ id: createId(), text: line }));
    const point = props.viewportCenter();
    const columns = Math.ceil(Math.sqrt(cards.length)), rows = Math.ceil(cards.length / columns);
    const center = openBoardPoint(scene, point, { width: columns * (STICKY_SIZE.width + 38) - 38, height: rows * (STICKY_SIZE.height + 38) - 38 });
    const next = edit(elements => insertBoardCards(elements, sceneId, cards, center, color));
    if (!next) return false;
    const ids = new Set(cards.map(card => card.id));
    const bounds = unionBounds(next.filter(element => ids.has(element.id)).map(presentationCameraBounds));
    if (bounds) props.focusBounds(bounds);
    props.setSelectedIds([...ids]);
    focusCanvas();
    return true;
  };

  const handleKey = (event: KeyboardEvent) => {
    if (disabled || !topic || !canEditTopic || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey
      || event.shiftKey || event.isComposing || (event.key !== "Tab" && event.key !== "Enter")) return false;
    const target = event.target;
    const surface = getCanvas();
    if (!(target instanceof HTMLElement) || !surface?.contains(target)
      || target.closest("button, a, input, textarea, select, [role=dialog], [role=menu], [data-presentation-overlay]")) return false;
    if (target.closest("[contenteditable]") && target.closest<HTMLElement>(".react-flow__node")?.dataset.id !== topic.id) return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) addTopic(event.key === "Tab" ? "child" : "sibling");
    return true;
  };

  const connect = (fromId: string, toId: string) => {
    if (disabled || hiddenIds.has(fromId) || hiddenIds.has(toId)) return false;
    const id = createId();
    return Boolean(edit(elements => connectBoardElements(elements, sceneId, fromId, toId, id)));
  };

  const tidy = (layout: BoardLayout) => {
    if (disabled) return;
    const next = edit(elements => tidyBoard(elements, sceneId, visibleSelection, layout));
    if (!next) return;
    const moved = new Set(next.filter((element, index) => element !== canvas.elements[index]).map(element => element.id));
    const bounds = unionBounds(next.filter(element => moved.has(element.id) && !hiddenIds.has(element.id)).map(presentationCameraBounds));
    if (bounds) props.focusBounds(bounds);
    requestAnimationFrame(focusCanvas);
  };

  const makePath = () => {
    if (disabled || !selected.length) return;
    const overviewId = createId();
    const stepIds = new Map<string, string>();
    const getId = (target: string) => {
      if (!stepIds.has(target)) stepIds.set(target, createId());
      return stepIds.get(target)!;
    };
    const plan = (elements: PresentationElement[], steps: typeof canvas.steps) =>
      createBoardPath(elements, steps, sceneId, visibleSelection, t("overview"), overviewId, getId);
    const next = plan(canvas.elements, canvas.steps);
    if (typeof next === "string") { toast.error(t(next === "limit" ? "pathLimit" : next === "size" ? "overviewSize" : "unableToCreatePath")); return; }
    dispatchBoardEdit(props.dispatch, {
      elements: (elements, steps) => {
        const updated = plan(elements, steps);
        return typeof updated === "string" ? elements : updated.elements;
      },
      steps: (steps, elements) => {
        if (elements === canvas.elements) return steps;
        const updated = plan(elements, steps);
        return typeof updated === "string" ? steps : updated.steps;
      },
    });
    props.showPath();
    props.focusBounds(next.bounds);
  };

  const toolbar = active && <div role="group" aria-label={t("tools")} data-testid="board-tools"
    className="flex w-max items-center gap-1.5 bg-background px-1 py-1">
    <Button size="sm" onClick={() => addCard(openBoardPoint(scene, props.viewportCenter(), STICKY_SIZE))} disabled={disabled || atLimit} data-testid="board-sticky">
      <StickyNote />{t("addSticky")}
    </Button>
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="sm" variant="ghost" aria-label={t("noteColor")} disabled={disabled} />}>
        <span className="size-3 rounded-sm border shadow-sm" style={{ backgroundColor: boardColors[color].fill, borderColor: boardColors[color].edge }} />
        <Palette />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-32">
        {(Object.keys(boardColors) as BoardColor[]).map(name => <DropdownMenuItem key={name}
          onClick={() => { setColor(name); edit(elements => recolorBoardCards(elements, sceneId, visibleSelection, name)); }}>
          <span className="size-3.5 rounded-sm border" style={{ backgroundColor: boardColors[name].fill, borderColor: boardColors[name].edge }} />
          {t(`colors.${name}`)}
        </DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
    <Button size="sm" variant="ghost" onClick={() => setPasteOpen(true)} disabled={disabled || atLimit} data-testid="board-paste"><ClipboardPaste />{t("paste")}</Button>
    <div className="mx-0.5 h-5 w-px bg-border" aria-hidden />
    <Button size="sm" variant="ghost" onClick={() => addTopic()} disabled={disabled || atLimit} data-testid="board-topic"><GitFork />{t("addTopic")}</Button>
    {topic && <>
      <Button size="sm" variant="ghost" disabled={disabled || !canEditTopic || canvas.elements.length + 2 > BOARD_ELEMENT_LIMIT} onClick={() => addTopic("child")}
        aria-keyshortcuts="Tab" title={t("childHint")} data-testid="board-child"><ArrowRight />{t("child")}</Button>
      <Button size="sm" variant="ghost" disabled={disabled || !canEditTopic || atLimit} onClick={() => addTopic("sibling")}
        aria-keyshortcuts="Enter" title={t("siblingHint")} data-testid="board-sibling"><ArrowDown />{t("sibling")}</Button>
      {!!branch.children.get(topic.id)?.length && <Button size="sm" variant="ghost" disabled={disabled || !canEditTopic} data-testid="board-toggle"
        onClick={() => { edit(elements => collapseBoardBranch(elements, sceneId, topic.id)); focusCanvas(); }}>
        {topic.board.collapsed ? t("expand") : t("collapse")}
      </Button>}
      {!!moveTargets.length && <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant="ghost" data-testid="board-move" />}><GitBranch />{t("moveBranch")}<ChevronDown /></DropdownMenuTrigger>
        <DropdownMenuContent className="min-w-44 max-w-64">
          {moveTargets.map(element => isBoardTopic(element) && <DropdownMenuItem key={element.id} className="truncate"
            onClick={() => {
              const id = createId();
              const after = edit(elements => connectBoardElements(elements, sceneId, element.id, topic.id, id, true));
              if (after) reveal(after.find(item => item.id === topic.id)!);
              else toast.error(t("unableToMove"));
              requestAnimationFrame(focusCanvas);
            }}>{element.content.text || t("newTopic")}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>}
    </>}
    {selected.length === 2 && <Button size="sm" variant="ghost" disabled={disabled || atLimit} onClick={() => connect(selected[0].id, selected[1].id)}><GitBranch />{t("connect")}</Button>}
    <div className="mx-0.5 h-5 w-px bg-border" aria-hidden />
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="sm" variant="outline" disabled={disabled || !hasTidyTargets} data-testid="board-layout" />}>
        <Grid2X2 />{t("tidy")}<ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-40">
        {boardLayouts.map(layout => {
          const Icon = layoutIcons[layout];
          return <DropdownMenuItem key={layout} data-testid={`board-layout-${layout}`} onClick={() => tidy(layout)}>
            <Icon />{t(`layouts.${layout}`)}
          </DropdownMenuItem>;
        })}
      </DropdownMenuContent>
    </DropdownMenu>
    <Button size="sm" variant="outline" disabled={disabled || !selected.length} onClick={makePath} data-testid="board-path">
      <PanelTop />{t("makePath")}
    </Button>
    <Dialog open={pasteOpen} onOpenChange={open => { setPasteOpen(open); if (!open) setDraft(""); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("paste")}</DialogTitle>
          <DialogDescription>{t("pasteDescription")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={event => {
          event.preventDefault();
          if (!lines.length || disabled) return;
          if (lines.some(line => line.length > 5000)) { toast.error(t("ideaTooLong")); return; }
          if (canvas.elements.length + lines.length > BOARD_ELEMENT_LIMIT) { toast.error(t("elementLimit")); return; }
          if (pasteLines(draft)) { setPasteOpen(false); setDraft(""); requestAnimationFrame(focusCanvas); }
        }}>
          <Textarea rows={7} aria-label={t("pasteInput")} data-testid="board-paste-input" value={draft} onChange={event => setDraft(event.target.value)} />
          <DialogFooter showCloseButton>
            <Button type="submit" disabled={disabled || !lines.length} data-testid="board-paste-submit">
              {t("pasteSubmit", { count: lines.length })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
  return { toolbar, addCard, hiddenIds, handleKey, pasteLines, connect };
}
