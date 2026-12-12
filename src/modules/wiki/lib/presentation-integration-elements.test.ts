import { describe, expect, it } from "vitest";
import { presentationElementSchema, presentationLinkSchema, type PresentationElement } from "./presentation";
import { integrationAccountingChart, integrationLinkElement, presentationWorkSelection } from "./presentation-integration-elements";
import { withoutPresentationIntegrationReferences } from "./presentation-integration-visibility";

const box = { id: "box", x: 0, y: 0, width: 400, height: 150, rotation: 0, parentId: undefined };
const group: PresentationElement = { ...box, type: "frame", content: { label: "Customer plans", shape: "none", color: "", isGroup: true } };
const idea = (id: string, text: string, y: number): PresentationElement => ({
  ...box, id, y, parentId: group.id, type: "text", content: { text, fontSize: 24, bold: false, color: "", align: "left" },
});

describe("presentation integration elements", () => {
  it("extracts a single idea or ordered descendant ideas without losing descriptions", () => {
    const a = idea("a", "Schedule a call\nInvite the whole team", 20);
    const b = idea("b", "Send the notes", 90);
    expect(presentationWorkSelection([b, a, group], ["a"]).task).toEqual({ title: "Schedule a call", description: "Invite the whole team" });
    expect(presentationWorkSelection([b, a, group], ["box"]).project).toEqual({
      title: "Customer plans",
      tasks: [{ title: "Schedule a call", description: "Invite the whole team" }, { title: "Send the notes", description: "" }],
    });
  });
  it("saves safe integration URLs and strips private references and chart values from deliveries", () => {
    const href = "/meetings/mine?decision=point.1";
    expect(presentationLinkSchema.safeParse(href).success).toBe(true);
    expect(presentationLinkSchema.safeParse("//private.example/meetings/mine").success).toBe(false);
    const link = integrationLinkElement(box, "Meeting decision", href);
    const chart = integrationAccountingChart({ ...box, id: "accounting" }, "Gross income 2026", { year: 2026, metric: "income" });
    expect(presentationElementSchema.parse(chart).content).toMatchObject({ accounting: { year: 2026, metric: "income" }, data: [{ label: "", value: 0 }] });
    chart.content.data = [{ label: "Private accounting value", value: 9876 }];
    const shared = withoutPresentationIntegrationReferences({ elements: [link, chart] });
    expect(shared.elements).toMatchObject([
      { type: "text", content: { text: "Meeting decision" } },
      { type: "text", id: "accounting", content: { text: "Gross income 2026" } },
    ]);
    const delivered = JSON.stringify(shared);
    for (const value of [href, "Private accounting value", "9876"]) expect(delivered).not.toContain(value);
  });
});
