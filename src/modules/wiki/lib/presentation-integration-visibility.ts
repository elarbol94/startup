import type { PresentationElement } from "./presentation";
import { isPresentationIntegrationHref } from "./presentation-integration-model";

/** Shared audiences receive authored labels and layout, without private record references. */
export function withoutPresentationIntegrationReferences<T extends { elements: PresentationElement[] }>(snapshot: T): T {
  return { ...snapshot, elements: snapshot.elements.map((element): PresentationElement => {
    if (element.type === "chart" && element.content.accounting) {
      return {
        ...element,
        type: "text",
        content: { text: element.content.title, fontSize: 24, bold: true, color: "", align: "center",
          body: { anchor: "middle" } },
      };
    }
    if ((element.type === "text" || element.type === "shape") && element.content.runs?.some(run => run.href && isPresentationIntegrationHref(run.href))) {
      const runs = element.content.runs.map((run) => {
        if (!run.href || !isPresentationIntegrationHref(run.href)) return run;
        const copy = { ...run };
        delete copy.href;
        return copy;
      });
      return { ...element, content: { ...element.content, runs } } as PresentationElement;
    }
    return element;
  }) };
}
