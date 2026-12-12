import type { PresentationSnapshot, PresentationCanvasAction, PresentationElement, PresentationBounds } from "../../lib/presentation";
import type { PresentationRecord } from "../../presentation-queries";

export interface WorkspaceProps {
  presentation: PresentationRecord;
  canvas: PresentationSnapshot;
  sceneId: string | null;
  selectedIds: string[];
  disabled: boolean;
  dispatch: (action: PresentationCanvasAction) => void;
  setSelectedIds: (ids: string[]) => void;
  getCanvas: () => HTMLElement | null;
  viewportCenter: () => { x: number; y: number };
  focusBounds: (bounds: PresentationBounds) => void;
  revealAtZoom?: (element: PresentationElement) => void;
  reveal: (element: PresentationElement) => void;
  flush: () => Promise<boolean>;
  showPath: () => void;
  editText: (id: string) => void;
}
export interface WorkspaceDialogProps extends WorkspaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}
