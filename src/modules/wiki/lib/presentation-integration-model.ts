import { z } from "zod";

export const accountingMetrics = ["income", "expenses", "balance"] as const;
export const accountingSourceSchema = z.object({
  year: z.number().int().min(1900).max(9999),
  metric: z.enum(accountingMetrics),
});
export type AccountingSource = z.infer<typeof accountingSourceSchema>;
export type AccountingPoint = { label: string; value: number };

export const integrationKinds = ["document", "meeting", "decision", "employee"] as const;
export type IntegrationKind = typeof integrationKinds[number];
export type IntegrationReference = { href: string; title: string; context?: string };

const segment = "[A-Za-z0-9_-]+";
const parameter = "(?:[A-Za-z0-9_.!~*'()-]|%[0-9A-Fa-f]{2})+";
const integrationHref = new RegExp(
  `^(?:/wiki/pages/${segment}|/meetings/${segment}(?:\\?decision=${parameter})?|/personnel\\?employee=${segment}|/projects/${segment}(?:\\?task=${segment})?|/\\?task=${segment})$`,
);

export function isPresentationIntegrationHref(value: string) {
  return integrationHref.test(value);
}
